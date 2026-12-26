/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, any>, Record<string, any>, any>
  export default component
}

declare module '*.css'

declare module 'better-sqlite3' {
  namespace Database {
    interface RunResult {
      changes: number
      lastInsertRowid: number | bigint
    }
    interface Statement {
      run(...params: any[]): RunResult
      get(...params: any[]): any
      all(...params: any[]): any[]
      pluck(toggleState?: boolean): this
    }
    interface Database {
      readonly open: boolean
      prepare(source: string): Statement
      exec(source: string): this
      pragma(source: string, options?: { simple?: boolean }): any
      transaction<T extends (...args: any[]) => any>(fn: T): T
      close(): this
    }
  }
  interface DatabaseConstructor {
    new (filename?: string | Buffer, options?: Record<string, any>): Database.Database
  }
  const Database: DatabaseConstructor
  export = Database
}
