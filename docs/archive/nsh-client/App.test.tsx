import { expect, open, test } from "nsh/test";
import type { Snapshot, Task } from "./src/types";

test("renders the shell", async () => {
  const app = await open("./App.tsx", {
    storage: { todoist_token: "test-token" },
  });
  expect(app.texts()).toContain("收件箱");
  expect(app.texts()).toContain("今天");
  expect(app.texts()).toContain("即将到来");
  expect(app.texts()).toContain("全部任务");
});

test("shows the sign-in screen without a token", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("Focus");
  expect(app.texts()).toContain("登录以同步你的任务");
  expect(app.texts()).toContain("登录");
  expect(app.texts()).toContain("没有账号？去注册");
});

// --- Fixtures -------------------------------------------------------------

/** `YYYY-MM-DD` in local time, as `src/dates.ts` writes it. */
function todayYmd(): string {
  const d = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function makeTask(id: string, content: string, dueDate: string | null = todayYmd()): Task {
  return {
    id,
    project_id: "proj-inbox",
    section_id: null,
    parent_id: null,
    content,
    description: "",
    priority: 4,
    due_date: dueDate,
    due_time: null,
    recurrence: null,
    completed: false,
    completed_at: null,
    position: 1,
    labels: [],
    child_count: 0,
    assignees: [],
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
}

function snapshotOf(tasks: Task[]): Snapshot {
  return {
    projects: [
      {
        id: "proj-inbox",
        name: "收件箱",
        color: "grey",
        position: 1,
        is_inbox: true,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    sections: [],
    tasks,
    labels: [],
    users: [],
    project_members: [],
  };
}

/**
 * Routes the app's requests to fixtures, so a test needs no running server.
 * Both the path and the full-URL form are listed: the stub matches either.
 */
function networkFor(snapshot: Snapshot) {
  const empty = { body: [] };
  return {
    "GET /api/snapshot": { body: snapshot },
    "GET http://127.0.0.1:8787/api/snapshot": { body: snapshot },
    "GET /api/tasks/*/comments": empty,
    "GET http://127.0.0.1:8787/api/tasks/*/comments": empty,
    "GET /api/tasks/*/attachments": empty,
    "GET http://127.0.0.1:8787/api/tasks/*/attachments": empty,
    // Column moves: PATCH the due date, POST the reorder.
    "PATCH /api/tasks/*": { body: {} },
    "PATCH http://127.0.0.1:8787/api/tasks/*": { body: {} },
    "POST /api/tasks/*/move": { body: [] },
    "POST http://127.0.0.1:8787/api/tasks/*/move": { body: [] },
  };
}

/** Opens the app signed in on a desktop-wide viewport, tasks loaded. */
async function openApp(snapshot: Snapshot, storage: Record<string, string>) {
  return open("./App.tsx", {
    width: 1200,
    height: 800,
    storage: { todoist_token: "test-token", ...storage },
    network: networkFor(snapshot),
  });
}

// --- Fix 1: the detail panel follows the theme ------------------------------

test("the detail panel paints dark in dark mode", async () => {
  const app = await openApp(snapshotOf([makeTask("task-a", "任务A")]), {
    "focus.dark": "1",
  });
  // The toggle reads "switch to light" only once dark() is on.
  await app.waitFor("label:切换到浅色模式");
  await app.waitFor("text:任务A");
  await app.press("text:任务A");
  await app.waitFor("id:detail-panel");
  const bg = app.viewStyle("id:detail-panel")?.backgroundColor ?? "";
  expect(bg).toMatch(/1c1c1e/i);
});

test("the detail panel stays light in light mode", async () => {
  const app = await openApp(snapshotOf([makeTask("task-a", "任务A")]), {});
  await app.waitFor("label:切换到深色模式");
  await app.waitFor("text:任务A");
  await app.press("text:任务A");
  await app.waitFor("id:detail-panel");
  const bg = app.viewStyle("id:detail-panel")?.backgroundColor ?? "";
  expect(bg).toMatch(/fbfbfb/i);
});

// --- Fix 2: the detail modal follows the selected task ----------------------

test("pressing another task switches the open detail", async () => {
  const app = await openApp(
    snapshotOf([makeTask("task-a", "任务A"), makeTask("task-b", "任务B")]),
    {},
  );
  await app.waitFor("text:任务A");
  await app.waitFor("text:任务B");

  // Open the detail modal on the first task.
  await app.press("text:任务A");
  await app.waitFor("id:detail-panel");
  expect(app.value("text:任务A")).toBe("任务A");

  // The detail is a centered modal now: its backdrop covers the list, so a
  // press on the scrim closes it (standard popup behaviour), and the next
  // task opens its own detail — the modal must show the NEW task, not the
  // stale one (regression for the frozen-detail bug).
  await app.press("id:detail-backdrop");
  await app.wait(300);
  await app.press("text:任务B");
  await app.waitFor("id:detail-panel");
  expect(app.value("text:任务B")).toBe("任务B");
  expect(app.value("text:任务A")).toBeNull();
});

// --- Fix 3: kanban columns accept multiple tasks ----------------------------

/** Two undated tasks (待办) and two dated ones (进行中). */
function kanbanSnapshot(): Snapshot {
  return snapshotOf([
    makeTask("task-a", "任务A", null),
    makeTask("task-b", "任务B", null),
    makeTask("task-c", "任务C"),
    makeTask("task-d", "任务D"),
  ]);
}

test("the kanban board holds several tasks per column", async () => {
  const app = await openApp(kanbanSnapshot(), {});
  // The sidebar's 看板 item is the only 看板 text while on the Today view.
  await app.press("text:看板");
  await app.waitFor("text:待办");
  await app.waitFor("text:进行中");
  for (const content of ["任务A", "任务B", "任务C", "任务D"]) {
    expect(app.texts()).toContain(content);
  }
});

test("dragging a task into 进行中 keeps it there", async () => {
  const app = await openApp(kanbanSnapshot(), {});
  await app.press("text:看板");
  await app.waitFor("id:kanban-card-task-a");
  // 待办 is the leftmost column; a rightward drag lands in 进行中.
  await app.drag("id:kanban-card-task-a", { x: 320, y: 0 });
  await app.wait(400);
  const texts = app.texts();
  expect(texts).toContain("任务A");
  // The card now renders inside the 进行中 column, after its header.
  expect(texts.indexOf("任务A")).toBeGreaterThan(texts.indexOf("进行中"));
});

test("dragging a dated task back to 待办 clears its due date", async () => {
  const app = await openApp(kanbanSnapshot(), {});
  await app.press("text:看板");
  await app.waitFor("id:kanban-card-task-c");
  // 进行中 is the middle column; a leftward drag lands back in 待办.
  await app.drag("id:kanban-card-task-c", { x: -320, y: 0 });
  await app.wait(400);
  const texts = app.texts();
  expect(texts.indexOf("任务C")).toBeGreaterThan(texts.indexOf("待办"));
  expect(texts.indexOf("任务C")).toBeLessThan(texts.indexOf("进行中"));
});

// --- Subtasks: nested rows, collapse, and drag-to-reparent --------------------

/** A parent task with one child, plus a second project for the drag test. */
function subtaskSnapshot(): Snapshot {
  const parent = makeTask("task-parent", "父任务");
  const child = makeTask("task-child", "子任务行", null);
  child.parent_id = "task-parent";
  child.position = 65536;
  return {
    ...snapshotOf([parent, child]),
    projects: [
      {
        id: "proj-inbox",
        name: "收件箱",
        color: "grey",
        position: 1,
        is_inbox: true,
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "proj-work",
        name: "工作",
        color: "blue",
        position: 2,
        is_inbox: false,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
  };
}

test("subtasks render nested and collapse hides them", async () => {
  const app = await openApp(subtaskSnapshot(), {});
  await app.waitFor("text:父任务");
  await app.waitFor("text:子任务行");

  // The collapse arrow lives on the parent row.
  await app.press("label:收起子任务");
  await app.wait(200);
  expect(app.texts()).not.toContain("子任务行");

  // Expanding brings the nested row back.
  await app.press("label:展开子任务");
  await app.wait(200);
  expect(app.texts()).toContain("子任务行");
});

test("dragging a task onto another makes it a subtask", async () => {
  const snap = subtaskSnapshot();
  // Both tasks live in 工作 so the draggable project list shows them together.
  snap.tasks.push(makeTask("task-a", "任务A", null));
  snap.tasks[snap.tasks.length - 1].project_id = "proj-work";
  snap.tasks.push(makeTask("task-b", "任务B", null));
  snap.tasks[snap.tasks.length - 1].project_id = "proj-work";
  const app = await openApp(snap, {});

  // Enter the 工作 project: its list is the draggable one.
  await app.waitFor("text:工作");
  await app.press("text:工作");
  await app.waitFor("text:任务B");

  // Drag 任务A's handle into the middle of 任务B's row: the reparent zone.
  await app.drag("id:drag-handle-task-a", { x: 380, y: 35 });
  await app.wait(500);

  // 任务A is now a subtask of 任务B: open B's detail and look inside.
  await app.press("text:任务B");
  await app.waitFor("id:detail-panel");
  const texts = app.texts();
  expect(texts).toContain("子任务 1");
  expect(texts).toContain("任务A");
});
