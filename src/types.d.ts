declare module 'sql.js' {
  interface SqlJsStatic {
    Database: new (data?: ArrayLike<number>) => Database;
  }
  interface Database {
    run(sql: string, params?: any[]): Database;
    prepare(sql: string): Statement;
    exec(sql: string): any[][];
    export(): Uint8Array;
    close(): void;
  }
  interface Statement {
    bind(params?: any[]): boolean;
    step(): boolean;
    get(): any[];
    getColumnNames(): string[];
    free(): boolean;
  }
  export default function initSqlJs(): Promise<SqlJsStatic>;
  export { Database };
}