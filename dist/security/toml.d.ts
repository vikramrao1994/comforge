export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export interface TomlTable {
    [key: string]: TomlValue;
}
export declare function parseToml(text: string, what?: string): TomlTable;
