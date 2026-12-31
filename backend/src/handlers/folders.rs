use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, Set,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use utoipa::ToSchema;

use crate::AppState;
use crate::entity::{folders, links, org_members};
use crate::handlers::links::{
    CredentialCheckFailed, LinkPage, LinkPageQuery, get_tags_by_link_ids, link_page, page_links,
};
use crate::utils::time::utc_rfc3339;
use crate::utils::validation::{check_id_list, check_name, check_optional_color};

// ============= DTOs =============

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateFolderRequest {
    pub name: String,
    pub color: Option<String>,
    pub org_id: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateFolderRequest {
    pub name: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema, utoipa::IntoParams)]
pub struct FolderQuery {
    pub org_id: Option<i32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FolderResponse {
    pub id: i32,
    pub name: String,
    pub color: Option<String>,
    pub user_id: Option<i32>,
    pub org_id: Option<i32>,
    pub created_at: String,
    pub link_count: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct MoveLinkToFolderRequest {
    /// Link IDs to move. At most 500; duplicates are ignored.
    pub link_ids: Vec<i32>,
}

// ============= Helper Functions =============

async fn get_user_id_from_header(
    db: &sea_orm::DatabaseConnection,
    headers: &HeaderMap,
) -> Result<Option<i32>, CredentialCheckFailed> {
    // Delegate to the shared resolver (handles both JWT and `opn_` API keys).
    crate::handlers::links::get_user_id_from_header(db, headers).await
}

/// Organization ownership always wins over the legacy `user_id` creator field.
/// A removed creator must not retain access to an organization folder.
async fn can_view_folder(
    db: &sea_orm::DatabaseConnection,
    folder: &folders::Model,
    user_id: i32,
) -> Result<bool, DbErr> {
    Ok(match folder.org_id {
        Some(org_id) => org_members::Entity::find()
            .filter(org_members::Column::OrgId.eq(org_id))
            .filter(org_members::Column::UserId.eq(user_id))
            .one(db)
            .await?
            .is_some(),
        None => folder.user_id == Some(user_id),
    })
}

async fn can_edit_folder(
    db: &sea_orm::DatabaseConnection,
    folder: &folders::Model,
    user_id: i32,
) -> Result<bool, DbErr> {
    Ok(match folder.org_id {
        Some(org_id) => {
            crate::handlers::organizations::member_can_edit(db, org_id, user_id).await?
        }
        None => folder.user_id == Some(user_id),
    })
}

fn db_error() -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({"error": "Database error"})),
    )
}

// ============= Handlers =============

/// Create a new folder
#[utoipa::path(
    post,
    path = "/folders",
    request_body = CreateFolderRequest,
    responses(
        (status = 201, description = "Folder created", body = FolderResponse),
        (status = 400, description = "Invalid request"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Insufficient permissions to create an organization folder"),
    ),
    tag = "Folders",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn create_folder(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateFolderRequest>,
) -> Result<(StatusCode, Json<FolderResponse>), (StatusCode, Json<serde_json::Value>)> {
    let user_id = get_user_id_from_header(&state.db, &headers)
        .await?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"error": "Unauthorized"})),
            )
        })?;

    // Org folders can only be created by members with edit rights (not viewers).
    if let Some(org_id) = payload.org_id
        && !crate::handlers::organizations::member_can_edit(&state.db, org_id, user_id)
            .await
            .map_err(|_| db_error())?
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(
                serde_json::json!({"error": "Insufficient permissions to create an organization folder"}),
            ),
        ));
    }

    if let Err(e) = check_name("Folder name", &payload.name)
        .and_then(|()| check_optional_color(payload.color.as_deref()))
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": e})),
        ));
    }

    let folder = folders::ActiveModel {
        name: Set(payload.name.clone()),
        color: Set(payload.color.clone().filter(|c| !c.is_empty())),
        user_id: Set(if payload.org_id.is_some() {
            None
        } else {
            Some(user_id)
        }),
        org_id: Set(payload.org_id),
        ..Default::default()
    };

    let folder = folder.insert(&state.db).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Failed to create folder"})),
        )
    })?;

    Ok((
        StatusCode::CREATED,
        Json(FolderResponse {
            id: folder.id,
            name: folder.name,
            color: folder.color,
            user_id: folder.user_id,
            org_id: folder.org_id,
            created_at: utc_rfc3339(folder.created_at),
            link_count: 0,
        }),
    ))
}

/// Get user's folders
#[utoipa::path(
    get,
    path = "/folders",
    params(FolderQuery),
    responses(
        (status = 200, description = "List of folders", body = Vec<FolderResponse>),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Not a member of this organization"),
        (status = 500, description = "The folders could not be read"),
    ),
    tag = "Folders",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn get_folders(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<FolderQuery>,
) -> Result<Json<Vec<FolderResponse>>, (StatusCode, Json<serde_json::Value>)> {
    let user_id = get_user_id_from_header(&state.db, &headers)
        .await?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"error": "Unauthorized"})),
            )
        })?;

    let mut folder_query = folders::Entity::find();

    if let Some(org_id) = query.org_id {
        // Verify user is member of this org before listing its folders
        use crate::entity::org_members;
        let is_member = org_members::Entity::find()
            .filter(org_members::Column::OrgId.eq(org_id))
            .filter(org_members::Column::UserId.eq(user_id))
            .one(&state.db)
            .await
            .map_err(|_| db_error())?
            .is_some();

        if !is_member {
            return Err((
                StatusCode::FORBIDDEN,
                Json(serde_json::json!({"error": "Not a member of this organization"})),
            ));
        }

        folder_query = folder_query.filter(folders::Column::OrgId.eq(org_id));
    } else {
        folder_query = folder_query.filter(folders::Column::UserId.eq(user_id));
    }

    let folders = folder_query
        .order_by_asc(folders::Column::Name)
        .all(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?;

    let folder_ids: Vec<i32> = folders.iter().map(|f| f.id).collect();
    let mut link_counts: HashMap<i32, i64> = HashMap::new();
    if !folder_ids.is_empty() {
        let rows: Vec<(Option<i32>, i64)> = links::Entity::find()
            .select_only()
            .column(links::Column::FolderId)
            .column_as(links::Column::Id.count(), "cnt")
            .filter(links::Column::FolderId.is_in(folder_ids))
            .filter(links::Column::DeletedAt.is_null())
            .group_by(links::Column::FolderId)
            .into_tuple()
            .all(&state.db)
            .await
            .map_err(|_| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({"error": "Database error"})),
                )
            })?;
        for (folder_id, count) in rows {
            if let Some(folder_id) = folder_id {
                link_counts.insert(folder_id, count);
            }
        }
    }

    let responses = folders
        .into_iter()
        .map(|folder| FolderResponse {
            id: folder.id,
            name: folder.name.clone(),
            color: folder.color.clone(),
            user_id: folder.user_id,
            org_id: folder.org_id,
            created_at: utc_rfc3339(folder.created_at),
            link_count: link_counts.get(&folder.id).copied().unwrap_or(0),
        })
        .collect();

    Ok(Json(responses))
}

/// Get folder by ID
#[utoipa::path(
    get,
    path = "/folders/{folder_id}",
    params(
        ("folder_id" = i32, Path, description = "Folder ID")
    ),
    responses(
        (status = 200, description = "Folder details", body = FolderResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden"),
        (status = 404, description = "Not found"),
    ),
    tag = "Folders",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn get_folder(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(folder_id): Path<i32>,
) -> Result<Json<FolderResponse>, (StatusCode, Json<serde_json::Value>)> {
    let user_id = get_user_id_from_header(&state.db, &headers)
        .await?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"error": "Unauthorized"})),
            )
        })?;

    let folder = folders::Entity::find_by_id(folder_id)
        .one(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"error": "Folder not found"})),
            )
        })?;

    if !can_view_folder(&state.db, &folder, user_id)
        .await
        .map_err(|_| db_error())?
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error": "Access denied"})),
        ));
    }

    let link_count = links::Entity::find()
        .filter(links::Column::FolderId.eq(folder.id))
        .filter(links::Column::DeletedAt.is_null())
        .count(&state.db)
        .await
        .map_err(|_| db_error())? as i64;

    Ok(Json(FolderResponse {
        id: folder.id,
        name: folder.name.clone(),
        color: folder.color.clone(),
        user_id: folder.user_id,
        org_id: folder.org_id,
        created_at: utc_rfc3339(folder.created_at),
        link_count,
    }))
}

/// Update folder
#[utoipa::path(
    put,
    path = "/folders/{folder_id}",
    params(
        ("folder_id" = i32, Path, description = "Folder ID")
    ),
    request_body = UpdateFolderRequest,
    responses(
        (status = 200, description = "Folder updated", body = FolderResponse),
        (status = 400, description = "Invalid request"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden"),
        (status = 404, description = "Not found"),
    ),
    tag = "Folders",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn update_folder(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(folder_id): Path<i32>,
    Json(payload): Json<UpdateFolderRequest>,
) -> Result<Json<FolderResponse>, (StatusCode, Json<serde_json::Value>)> {
    let user_id = get_user_id_from_header(&state.db, &headers)
        .await?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"error": "Unauthorized"})),
            )
        })?;

    let folder = folders::Entity::find_by_id(folder_id)
        .one(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"error": "Folder not found"})),
            )
        })?;

    if !can_edit_folder(&state.db, &folder, user_id)
        .await
        .map_err(|_| db_error())?
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error": "Insufficient permissions"})),
        ));
    }

    if let Err(e) = payload
        .name
        .as_deref()
        .map_or(Ok(()), |name| check_name("Folder name", name))
        .and_then(|()| check_optional_color(payload.color.as_deref()))
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": e})),
        ));
    }

    let mut folder: folders::ActiveModel = folder.into();

    if let Some(name) = payload.name {
        folder.name = Set(name);
    }
    if let Some(color) = payload.color {
        folder.color = Set(Some(color).filter(|c| !c.is_empty()));
    }

    let folder = folder.update(&state.db).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Failed to update folder"})),
        )
    })?;

    let link_count = links::Entity::find()
        .filter(links::Column::FolderId.eq(folder.id))
        .filter(links::Column::DeletedAt.is_null())
        .count(&state.db)
        .await
        .unwrap_or(0) as i64;

    Ok(Json(FolderResponse {
        id: folder.id,
        name: folder.name.clone(),
        color: folder.color.clone(),
        user_id: folder.user_id,
        org_id: folder.org_id,
        created_at: utc_rfc3339(folder.created_at),
        link_count,
    }))
}

/// Delete folder
#[utoipa::path(
    delete,
    path = "/folders/{folder_id}",
    params(
        ("folder_id" = i32, Path, description = "Folder ID")
    ),
    responses(
        (status = 204, description = "Folder deleted"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden"),
        (status = 404, description = "Not found"),
    ),
    tag = "Folders",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn delete_folder(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(folder_id): Path<i32>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    let user_id = get_user_id_from_header(&state.db, &headers)
        .await?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"error": "Unauthorized"})),
            )
        })?;

    let folder = folders::Entity::find_by_id(folder_id)
        .one(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"error": "Folder not found"})),
            )
        })?;

    if !can_edit_folder(&state.db, &folder, user_id)
        .await
        .map_err(|_| db_error())?
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error": "Insufficient permissions"})),
        ));
    }

    // fk-link-folder_id is ON DELETE SET NULL, so a single DELETE unfiles
    // links in the same statement. A prior UPDATE then DELETE could unfile
    // and then fail, leaving an empty folder behind.
    folders::Entity::delete_by_id(folder_id)
        .exec(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Failed to delete folder"})),
            )
        })?;

    Ok(StatusCode::NO_CONTENT)
}

/// Move links to folder
#[utoipa::path(
    post,
    path = "/folders/{folder_id}/links",
    params(
        ("folder_id" = i32, Path, description = "Folder ID")
    ),
    request_body = MoveLinkToFolderRequest,
    responses(
        (status = 200, description = "Links moved (`{\"moved\": N}`); ids the caller cannot move are skipped and not counted"),
        (status = 400, description = "More than 500 link ids"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden"),
        (status = 404, description = "Folder not found"),
    ),
    tag = "Folders",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn move_links_to_folder(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(folder_id): Path<i32>,
    Json(payload): Json<MoveLinkToFolderRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let user_id = get_user_id_from_header(&state.db, &headers)
        .await?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"error": "Unauthorized"})),
            )
        })?;

    let link_ids = check_id_list(payload.link_ids).map_err(|error| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": error})),
        )
    })?;

    // Verify folder exists and user has access
    let folder = folders::Entity::find_by_id(folder_id)
        .one(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"error": "Folder not found"})),
            )
        })?;

    // Moving links mutates both the folder and every selected link. Organization
    // folders therefore require current edit membership, not creator identity.
    if !can_edit_folder(&state.db, &folder, user_id)
        .await
        .map_err(|_| db_error())?
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error": "Access denied"})),
        ));
    }

    // One statement for the whole list. The scope filter keeps a move inside
    // the folder's own side of the personal/organization boundary: for an org
    // folder `can_edit_folder` already proved current edit membership in this
    // exact org, so the creator `user_id` is intentionally irrelevant there.
    let in_scope = match folder.org_id {
        Some(org_id) => Condition::all().add(links::Column::OrgId.eq(org_id)),
        None => Condition::all()
            .add(links::Column::OrgId.is_null())
            .add(links::Column::UserId.eq(user_id)),
    };
    let moved_count = links::Entity::update_many()
        .col_expr(links::Column::FolderId, Expr::value(folder_id))
        .filter(links::Column::Id.is_in(link_ids))
        .filter(links::Column::DeletedAt.is_null())
        .filter(in_scope)
        .exec(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Failed to move links"})),
            )
        })?
        .rows_affected;

    Ok(Json(serde_json::json!({
        "moved": moved_count
    })))
}

/// Get links in folder
#[utoipa::path(
    get,
    path = "/folders/{folder_id}/links",
    params(
        ("folder_id" = i32, Path, description = "Folder ID"),
        LinkPageQuery
    ),
    responses(
        (
            status = 200,
            description = "Non-deleted links in folder, newest first (limit defaults to 1000, maximum 1000)",
            body = Vec<LinkResponse>,
            headers(("X-Total-Count" = u64, description = "How many links the folder holds, ignoring `limit` and `offset`"))
        ),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden"),
        (status = 404, description = "Folder not found"),
    ),
    tag = "Folders",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn get_folder_links(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(folder_id): Path<i32>,
    Query(page): Query<LinkPageQuery>,
) -> Result<LinkPage, (StatusCode, Json<serde_json::Value>)> {
    let user_id = get_user_id_from_header(&state.db, &headers)
        .await?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"error": "Unauthorized"})),
            )
        })?;

    // Verify folder exists and user has access
    let folder = folders::Entity::find_by_id(folder_id)
        .one(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"error": "Folder not found"})),
            )
        })?;

    if !can_view_folder(&state.db, &folder, user_id)
        .await
        .map_err(|_| db_error())?
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error": "Access denied"})),
        ));
    }

    let folder_links = links::Entity::find()
        .filter(links::Column::FolderId.eq(folder_id))
        .filter(links::Column::DeletedAt.is_null());

    let total = folder_links.clone().count(&state.db).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Database error"})),
        )
    })?;

    // Same paging as GET /links; `id` keeps rows created in the same instant
    // in one order across pages.
    let folder_links = folder_links
        .order_by_desc(links::Column::CreatedAt)
        .order_by_desc(links::Column::Id);
    let mut links_list = page_links(folder_links, page.limit, page.offset)
        .all(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?;

    for link in &mut links_list {
        state.click_buffer.include_pending(link);
    }
    let page_ids: Vec<i32> = links_list.iter().map(|l| l.id).collect();
    let mut tags_by_link = get_tags_by_link_ids(&state.db, &page_ids)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": "Database error"})),
            )
        })?;

    let base_url = crate::handlers::links::get_base_url();
    let api_url = crate::handlers::links::get_api_url();
    let mut responses = Vec::new();
    for l in links_list {
        let link_tags = tags_by_link.remove(&l.id).unwrap_or_default();
        responses.push(crate::handlers::links::LinkResponse {
            id: l.id,
            code: l.code.clone(),
            short_url: format!("{}/{}", base_url, l.code),
            api_url: format!("{}/{}", api_url, l.code),
            original_url: l.original_url.clone(),
            title: l.title.clone(),
            click_count: l.click_count,
            created_at: utc_rfc3339(l.created_at),
            expires_at: l.expires_at.map(utc_rfc3339),
            has_password: l.password_hash.is_some(),
            notes: l.notes.clone(),
            folder_id: l.folder_id,
            org_id: l.org_id,
            starts_at: l.starts_at.map(utc_rfc3339),
            max_clicks: l.max_clicks,
            burn_after_reading: l.burn_after_reading,
            burned_at: l.burned_at.map(utc_rfc3339),
            safe_link_interstitial: l.safe_link_interstitial,
            bio_visible: l.bio_visible,
            bio_label: l.bio_label.clone(),
            bio_position: l.bio_position,
            is_active: l.is_active(),
            is_pinned: l.is_pinned,
            tags: link_tags,
        });
    }

    Ok(link_page(total, responses))
}
