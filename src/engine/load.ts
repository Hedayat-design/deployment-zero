import type { SqlJsStatic } from "sql.js";
import type { ModelFile } from "./model";
import type { Assets, HospitalFile } from "./world";

export async function loadAssets(base = "./"): Promise<Assets> {
  const get = async (p: string) => {
    const r = await fetch(base + p);
    if (!r.ok) throw new Error(`Could not load ${p} (${r.status})`);
    return r.json();
  };
  const [{ default: initSqlJs }, { default: wasmUrl }, hospital, model] = await Promise.all([
    import("sql.js"), import("sql.js/dist/sql-wasm.wasm?url"), get("data/hospital.json"), get("data/model.json"),
  ]);
  const sql: SqlJsStatic = await initSqlJs({ locateFile: () => wasmUrl });
  return { hospital: hospital as HospitalFile, model: model as ModelFile, sql };
}
