//! Store-level tests: the behaviour the client depends on.

use todoist_server::model::{LabelInput, ProjectInput, TaskInput, TaskQuery};
use todoist_server::store::DbInner;

const ME: &str = "me";

fn task(content: &str) -> TaskInput {
    TaskInput {
        content: Some(content.to_string()),
        ..Default::default()
    }
}

#[test]
fn seeds_inbox_and_projects() {
    let db = DbInner::in_memory().unwrap();
    let snap = db.snapshot(ME).unwrap();
    assert!(snap.projects.iter().any(|p| p.is_inbox));
    assert!(snap.projects.len() >= 3);
}

#[test]
fn creates_tasks_in_the_inbox_by_default() {
    let db = DbInner::in_memory().unwrap();
    let t = db.create_task(task("写周报"), ME).unwrap();
    let inbox = db
        .snapshot(ME)
        .unwrap()
        .projects
        .into_iter()
        .find(|p| p.is_inbox)
        .unwrap();
    assert_eq!(t.project_id, inbox.id);
    assert_eq!(t.priority, 4);
    assert!(!t.completed);
}

#[test]
fn completes_and_uncompletes() {
    let db = DbInner::in_memory().unwrap();
    let t = db.create_task(task("买咖啡豆"), ME).unwrap();
    let done = db
        .update_task(
            &t.id,
            TaskInput {
                completed: Some(true),
                ..Default::default()
            },
            ME,
        )
        .unwrap();
    assert!(done.completed);
    assert!(done.completed_at.is_some());

    let open = db
        .update_task(
            &t.id,
            TaskInput {
                completed: Some(false),
                ..Default::default()
            },
            ME,
        )
        .unwrap();
    assert!(!open.completed);
    assert!(open.completed_at.is_none());
}

#[test]
fn completed_tasks_leave_the_open_list() {
    let db = DbInner::in_memory().unwrap();
    let t = db.create_task(task("整理书桌"), ME).unwrap();
    db.update_task(
        &t.id,
        TaskInput {
            completed: Some(true),
            ..Default::default()
        },
        ME,
    )
    .unwrap();
    let open = db.query_tasks(&TaskQuery::default(), ME).unwrap();
    assert!(open.iter().all(|x| x.id != t.id));
    let all = db
        .query_tasks(&TaskQuery {
            completed: Some(true),
            ..Default::default()
        }, ME)
        .unwrap();
    assert!(all.iter().any(|x| x.id == t.id));
}

#[test]
fn due_date_views_split_today_and_upcoming() {
    let db = DbInner::in_memory().unwrap();
    let today = todoist_server::dates::today_string();
    db.create_task(TaskInput {
        due_date: Some(Some(today.clone())),
        ..task("今日事")
    }, ME).unwrap();
    db.create_task(TaskInput {
        due_date: Some(Some("2999-01-01".into())),
        ..task("未来事")
    }, ME).unwrap();

    let today_list = db
        .query_tasks(&TaskQuery {
            view: Some("today".into()),
            ..Default::default()
        }, ME)
        .unwrap();
    assert_eq!(today_list.len(), 1);
    assert_eq!(today_list[0].content, "今日事");

    let upcoming = db
        .query_tasks(&TaskQuery {
            view: Some("upcoming".into()),
            ..Default::default()
        }, ME)
        .unwrap();
    assert_eq!(upcoming.len(), 1);
    assert_eq!(upcoming[0].content, "未来事");
}

#[test]
fn subtasks_complete_with_their_parent() {
    let db = DbInner::in_memory().unwrap();
    let parent = db.create_task(task("发布 v1"), ME).unwrap();
    let child = db
        .create_task(TaskInput {
            parent_id: Some(Some(parent.id.clone())),
            ..task("写更新日志")
        }, ME)
        .unwrap();
    assert_eq!(db.get_task(&parent.id).unwrap().child_count, 1);

    db.update_task(
        &parent.id,
        TaskInput {
            completed: Some(true),
            ..Default::default()
        },
        ME,
    )
    .unwrap();
    assert!(db.get_task(&child.id).unwrap().completed);
}

#[test]
fn labels_are_shared_by_name() {
    let db = DbInner::in_memory().unwrap();
    let a = db.create_task(task("起草方案"), ME).unwrap();
    db.attach_label(&a.id, "深度工作").unwrap();
    let b = db.create_task(task("评审方案"), ME).unwrap();
    db.attach_label(&b.id, "深度工作").unwrap();

    let labels = db.snapshot(ME).unwrap().labels;
    assert_eq!(labels.iter().filter(|l| l.name == "深度工作").count(), 1);

    let tagged = db
        .query_tasks(&TaskQuery {
            label: Some("深度工作".into()),
            ..Default::default()
        }, ME)
        .unwrap();
    assert_eq!(tagged.len(), 2);

    db.detach_label(&a.id, "深度工作").unwrap();
    assert!(db.get_task(&a.id).unwrap().labels.is_empty());
}

#[test]
fn moving_a_task_changes_project_and_order() {
    let db = DbInner::in_memory().unwrap();
    let first = db
        .create_task(TaskInput {
            project_id: Some("work".into()),
            ..task("一")
        }, ME)
        .unwrap();
    let second = db
        .create_task(TaskInput {
            project_id: Some("work".into()),
            ..task("二")
        }, ME)
        .unwrap();
    assert!(second.position > first.position);

    db.move_task(&second.id, None, Some(&first.id)).unwrap();
    let t2 = db.get_task(&second.id).unwrap();
    assert_eq!(t2.project_id, "work");
    assert!(t2.position < first.position);

    db.move_task(&second.id, Some("life"), None).unwrap();
    let moved = db.get_task(&second.id).unwrap();
    assert_eq!(moved.project_id, "life");
    assert!(moved.position >= 1.0);

    let ordered = db
        .query_tasks(&TaskQuery {
            project_id: Some("work".into()),
            ..Default::default()
        }, ME)
        .unwrap();
    assert_eq!(ordered.first().map(|t| t.content.as_str()), Some("一"));
}

#[test]
fn projects_can_be_created_renamed_and_deleted() {
    let db = DbInner::in_memory().unwrap();
    let p = db
        .create_project(ProjectInput {
            name: Some("读书".into()),
            color: Some("purple".into()),
            position: None,
        })
        .unwrap();
    db.create_task(TaskInput {
        project_id: Some(p.id.clone()),
        ..task("读完《Rust 程序设计》")
    }, ME).unwrap();

    let renamed = db
        .update_project(
            &p.id,
            ProjectInput {
                name: Some("阅读".into()),
                color: None,
                position: None,
            },
        )
        .unwrap();
    assert_eq!(renamed.name, "阅读");

    db.delete_project(&p.id).unwrap();
    assert!(db.snapshot(ME).unwrap().projects.iter().all(|x| x.id != p.id));
    assert!(db.snapshot(ME).unwrap().tasks.iter().all(|t| t.project_id != p.id));
}

#[test]
fn inbox_cannot_be_deleted() {
    let db = DbInner::in_memory().unwrap();
    let inbox = db
        .snapshot(ME)
        .unwrap()
        .projects
        .into_iter()
        .find(|p| p.is_inbox)
        .unwrap();
    assert!(db.delete_project(&inbox.id).is_err());
}

#[test]
fn search_matches_content_and_description() {
    let db = DbInner::in_memory().unwrap();
    db.create_task(TaskInput {
        description: Some("联系供应商确认交付时间".into()),
        ..task("采购键盘")
    }, ME).unwrap();
    let found = db
        .query_tasks(&TaskQuery {
            q: Some("供应商".into()),
            ..Default::default()
        }, ME)
        .unwrap();
    assert_eq!(found.len(), 1);
}

#[test]
fn labels_can_be_created_and_deleted() {
    let db = DbInner::in_memory().unwrap();
    let l = db
        .create_label(LabelInput {
            name: Some("等待对方".into()),
            color: Some("orange".into()),
        })
        .unwrap();
    assert!(db.create_label(LabelInput { name: Some("等待对方".into()), color: None }).is_err());
    db.delete_label(&l.id).unwrap();
    assert!(db.snapshot(ME).unwrap().labels.iter().all(|x| x.id != l.id));
}

#[test]
fn empty_content_is_rejected() {
    let db = DbInner::in_memory().unwrap();
    assert!(db.create_task(task("   "), ME).is_err());
    assert!(db.create_task(TaskInput::default(), ME).is_err());
}

#[test]
fn comments_round_trip_against_a_task() {
    let db = DbInner::in_memory().unwrap();
    let t = db.create_task(task("发布 v1"), ME).unwrap();

    let comment = db
        .create_comment(&t.id, ME, "记得带上 changelog")
        .unwrap();
    assert_eq!(comment.user_name, "我");
    assert_eq!(comment.content, "记得带上 changelog");
    assert_eq!(comment.task_id, t.id);

    let list = db.list_comments(&t.id).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, comment.id);

    let other = db.create_task(task("另一个任务"), ME).unwrap();
    db.create_comment(&other.id, "xiaoming", "看看这个").unwrap();
    assert_eq!(db.list_comments(&t.id).unwrap().len(), 1);
    assert_eq!(db.list_comments(&other.id).unwrap().len(), 1);

    db.delete_comment(&comment.id).unwrap();
    assert!(db.list_comments(&t.id).unwrap().is_empty());
}

#[test]
fn a_comment_needs_a_real_task_and_text() {
    let db = DbInner::in_memory().unwrap();
    let t = db.create_task(task("写文档"), ME).unwrap();
    assert!(db.create_comment("no-such-task", ME, "x").is_err());
    assert!(db.create_comment(&t.id, ME, "   ").is_err());
}

#[test]
fn json_null_clears_a_nullable_field() {
    let cleared: TaskInput = serde_json::from_str(r#"{"due_date": null}"#).unwrap();
    assert_eq!(cleared.due_date, Some(None));

    let kept: TaskInput = serde_json::from_str(r#"{}"#).unwrap();
    assert_eq!(kept.due_date, None);

    let set: TaskInput = serde_json::from_str(r#"{"due_date": "2026-12-05"}"#).unwrap();
    assert_eq!(set.due_date, Some(Some("2026-12-05".to_string())));

    let db = DbInner::in_memory().unwrap();
    let t = db
        .create_task(TaskInput {
            content: Some("拖回待办".to_string()),
            due_date: Some(Some("2026-12-05".to_string())),
            ..Default::default()
        }, ME)
        .unwrap();
    assert_eq!(t.due_date, Some("2026-12-05".to_string()));

    let parsed: TaskInput = serde_json::from_str(r#"{"due_date": null}"#).unwrap();
    let after = db.update_task(&t.id, parsed, ME).unwrap();
    assert_eq!(after.due_date, None);
}

#[test]
fn admin_users_and_overview_report_counts() {
    let db = DbInner::in_memory().unwrap();
    let user = db.create_user("admin@test.com", "pw123456", "管理员").unwrap();
    let proj = db.create_project(ProjectInput { name: Some("工作".to_string()), color: Some("blue".to_string()), position: Some(1.0) }).unwrap();
    db.add_project_member(&proj.id, &user.id, "member").unwrap();
    let task = db.create_task(TaskInput { content: Some("任务一".to_string()), project_id: Some(proj.id.clone()), ..Default::default() }, &user.id).unwrap();
    db.update_task(&task.id, TaskInput {
        completed: Some(true),
        assignee_ids: Some(vec![user.id.clone()]),
        ..Default::default()
    }, &user.id).unwrap();
    db.create_comment(&task.id, &user.id, "评论一条").unwrap();

    let users = db.admin_users().unwrap();
    let row = users.iter().find(|u| u.id == user.id).expect("registered user listed");
    assert_eq!(row.project_count, 1);
    assert_eq!(row.assigned_count, 1);
    assert_eq!(row.assigned_completed, 1);
    assert_eq!(row.comment_count, 1);

    let overview = db.admin_overview().unwrap();
    assert!(overview.users >= 1);
    assert!(overview.projects >= 4);
    assert_eq!(overview.tasks, 1);
    assert_eq!(overview.completed_tasks, 1);
    assert!(overview.comments >= 1);
    assert!(overview.memberships >= 1);
}
