use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::Duration;

// 画布按需加载工作流。JSON 原文直接交给 WebView，避免 IPC 重复解析大项目。
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    id: String,
    name: String,
    workflow: Option<String>,
    #[serde(default)]
    locked: bool,
    parent_id: Option<String>,
    created_at: i64,
    updated_at: i64,
    #[serde(default)]
    node_count: i64,
}

fn open() -> Result<Connection, String> {
    let path = std::env::var("CREATEFLOW_DB_PATH")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::data_local_dir().map(|dir| dir.join("CreateFlow").join("createflow.db")))
        .ok_or("找不到项目目录")?;
    // Sidecar 初始化既有表结构后才打开，避免创建第二份数据库。
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|e| e.to_string())?;
    db.busy_timeout(Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    Ok(db)
}

fn decode(row: &Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        workflow: row.get(2)?,
        locked: row.get(3)?,
        parent_id: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
        node_count: row.get(7)?,
    })
}

fn load(db: &Connection, id: &str) -> rusqlite::Result<Option<Project>> {
    db.query_row(
        "SELECT id,name,workflow_json,locked,parent_id,created_at,updated_at,0 FROM projects WHERE id=?",
        [id], decode,
    ).optional()
}

#[tauri::command]
pub async fn project_load(id: String) -> Result<Option<Project>, String> {
    load(&open()?, &id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn project_index() -> Result<(String, Vec<Project>, Option<Project>), String> {
    let mut db = open()?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let mut query = tx
        .prepare(
            "SELECT id,name,NULL,locked,parent_id,created_at,updated_at,
          COALESCE(json_array_length(workflow_json,'$.nodes'),0)
         FROM projects ORDER BY sort_order ASC, updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let list = query
        .query_map([], decode)
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    let active: Option<String> = tx
        .query_row(
            "SELECT json_extract(value_json,'$') FROM kv_settings WHERE key='active_project_id'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let id = active
        .filter(|id| list.iter().any(|p| &p.id == id))
        .or_else(|| list.first().map(|p| p.id.clone()))
        .unwrap_or_default();
    let project = load(&tx, &id).map_err(|e| e.to_string())?;
    Ok((id, list, project))
}

fn save(
    db: &mut Connection,
    projects: &[Project],
    active: Option<String>,
    full: bool,
) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if full {
        tx.execute_batch(
            "CREATE TEMP TABLE IF NOT EXISTS kept(id TEXT PRIMARY KEY); DELETE FROM kept;",
        )?;
    }
    for (index, project) in projects.iter().enumerate() {
        let order = if full { Some(index as i64) } else { None };
        if full {
            tx.execute("INSERT INTO kept VALUES (?)", [&project.id])?;
        }
        if let Some(workflow) = &project.workflow {
            tx.execute(
                "INSERT INTO projects(id,name,workflow_json,locked,parent_id,created_at,updated_at,sort_order)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,coalesce(?8,0))
                 ON CONFLICT(id) DO UPDATE SET name=?2,workflow_json=?3,locked=?4,parent_id=?5,
                 updated_at=?7,sort_order=coalesce(?8,projects.sort_order)",
                params![project.id,project.name,workflow,project.locked,project.parent_id,
                        project.created_at,project.updated_at,order],
            )?;
        } else {
            // 未打开的标签仅更新目录信息和名称，保留节点、队列及运行结果。
            let changed = tx.execute(
                "UPDATE projects SET workflow_json=CASE WHEN name<>?2 THEN json_set(workflow_json,'$.name',?2)
                 ELSE workflow_json END,name=?2,locked=?3,parent_id=?4,updated_at=?5,
                 sort_order=coalesce(?6,sort_order) WHERE id=?1",
                params![project.id,project.name,project.locked,project.parent_id,project.updated_at,order],
            )?;
            if changed == 0 {
                return Err(rusqlite::Error::QueryReturnedNoRows);
            }
        }
    }
    if full {
        tx.execute(
            "DELETE FROM projects WHERE id NOT IN (SELECT id FROM kept)",
            [],
        )?;
    }
    if let Some(id) = active {
        tx.execute(
            "INSERT INTO kv_settings(key,value_json) VALUES('active_project_id',json_quote(?))
                    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
            [id],
        )?;
    }
    tx.commit()
}

#[tauri::command]
pub async fn project_save(
    projects: Vec<Project>,
    active: Option<String>,
    full: bool,
) -> Result<(), String> {
    save(&mut open()?, &projects, active, full).map_err(|e| e.to_string())
}

fn storage_key(project_id: Option<String>, models: Option<bool>) -> String {
    if models == Some(true) {
        return "model_settings".into();
    }
    match project_id {
        Some(id) => format!("workflow_history:{}", id),
        None => "app_settings".into(),
    }
}

#[tauri::command]
pub async fn storage_read(project_id: Option<String>, models: Option<bool>) -> Result<Option<String>, String> {
    open()?.query_row(
        "SELECT value_json FROM kv_settings WHERE key=?",
        [storage_key(project_id, models)],
        |row| row.get(0),
    ).optional().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn storage_write(project_id: Option<String>, models: Option<bool>, value: String) -> Result<(), String> {
    open()?.execute(
        "INSERT INTO kv_settings(key,value_json) VALUES(?1,json(?2))
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
        params![storage_key(project_id, models), value],
    ).map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn media_index() -> Result<Vec<String>, String> {
    let db = open()?;
    let mut query = db.prepare(
        "SELECT json_object('id',id,'kind',kind,'filename',filename,'mime',mime,
          'size',size,'prompt',prompt,'model',model,'nodeTitle',node_title,'createdAt',created_at)
         FROM media_cache ORDER BY created_at DESC LIMIT 300",
    ).map_err(|e| e.to_string())?;
    let rows = query.query_map([], |row| row.get(0)).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_unloaded_projects_and_rolls_back_partial_writes() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT,workflow_json TEXT,locked INTEGER,parent_id TEXT,created_at INTEGER,updated_at INTEGER,sort_order INTEGER);
            CREATE TABLE kv_settings(key TEXT PRIMARY KEY,value_json TEXT);").unwrap();
        let id = "9223372036854775807";
        let mut project = Project {
            id: id.into(),
            name: "first".into(),
            workflow: Some(
                r#"{"name":"first","nodes":[{"id":"001","data":{"awaitingOutput":true}}]}"#.into(),
            ),
            locked: false,
            parent_id: None,
            created_at: 1,
            updated_at: 2,
            node_count: 1,
        };
        save(
            &mut db,
            std::slice::from_ref(&project),
            Some(id.into()),
            true,
        )
        .unwrap();
        project.workflow = None;
        project.name = "second".into();
        save(&mut db, std::slice::from_ref(&project), None, true).unwrap();
        let old = load(&db, id).unwrap().unwrap();
        assert!(old.workflow.as_ref().unwrap().contains("awaitingOutput"));
        assert!(old.workflow.as_ref().unwrap().contains("second"));
        project.name = "loses".into();
        assert!(save(&mut db, &[project, old], None, true).is_err());
        assert_eq!(load(&db, id).unwrap().unwrap().name, "second");
    }
}
