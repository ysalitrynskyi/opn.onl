//! Whose standing decides whether a short link may still be served.

use std::collections::{HashMap, HashSet};

use sea_orm::sea_query::Query;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect,
};

use crate::entity::{links, organizations, users};

/// `false` when the account that answers for `link` is disabled or deleted.
///
/// A personal link answers to the account that created it. An org link
/// belongs to the team, so it answers to the org's owner: a disabled ordinary
/// member must not take the team's links down with them. One primary-key
/// lookup either way. Links with no owner at all (anonymous creation) have no
/// account to lose and stay live.
pub async fn link_owner_is_active<C: ConnectionTrait>(
    db: &C,
    link: &links::Model,
) -> Result<bool, DbErr> {
    let owner = match (link.org_id, link.user_id) {
        (Some(org_id), _) => users::Column::Id.in_subquery(
            Query::select()
                .column(organizations::Column::OwnerId)
                .from(organizations::Entity)
                .and_where(organizations::Column::Id.eq(org_id))
                .to_owned(),
        ),
        (None, Some(user_id)) => users::Column::Id.eq(user_id),
        (None, None) => return Ok(true),
    };

    Ok(users::Entity::find()
        .select_only()
        .column(users::Column::Id)
        .filter(owner)
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_null())
        .into_tuple::<i32>()
        .one(db)
        .await?
        .is_some())
}

/// The links that [`link_owner_is_active`] refuses, by id, with the reason in
/// words. For a page of links: two queries however many there are.
pub async fn stopped_by_owner<'a, C: ConnectionTrait>(
    db: &C,
    links: impl Iterator<Item = &'a links::Model> + Clone,
) -> Result<HashMap<i32, &'static str>, DbErr> {
    let org_ids: HashSet<i32> = links.clone().filter_map(|link| link.org_id).collect();
    let org_owners: HashMap<i32, i32> = if org_ids.is_empty() {
        HashMap::new()
    } else {
        organizations::Entity::find()
            .select_only()
            .column(organizations::Column::Id)
            .column(organizations::Column::OwnerId)
            .filter(organizations::Column::Id.is_in(org_ids))
            .into_tuple::<(i32, i32)>()
            .all(db)
            .await?
            .into_iter()
            .collect()
    };
    let owner_of = |link: &links::Model| match link.org_id {
        Some(org_id) => org_owners.get(&org_id).copied(),
        None => link.user_id,
    };

    let owner_ids: HashSet<i32> = links.clone().filter_map(owner_of).collect();
    if owner_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let stopped: HashMap<i32, &'static str> = users::Entity::find()
        .select_only()
        .column(users::Column::Id)
        .column(users::Column::DeletedAt)
        .filter(users::Column::Id.is_in(owner_ids))
        .filter(
            Condition::any()
                .add(users::Column::DeletedAt.is_not_null())
                .add(users::Column::DisabledAt.is_not_null()),
        )
        .into_tuple::<(i32, Option<chrono::NaiveDateTime>)>()
        .all(db)
        .await?
        .into_iter()
        .map(|(id, deleted_at)| {
            let reason = if deleted_at.is_some() {
                "Owner is deleted"
            } else {
                "Owner is disabled"
            };
            (id, reason)
        })
        .collect();

    Ok(links
        .filter_map(|link| Some((link.id, *stopped.get(&owner_of(link)?)?)))
        .collect())
}
