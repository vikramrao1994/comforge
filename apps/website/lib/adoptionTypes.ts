/** The setup prompt catalog's shape (lib/adoption.ts builds it); import-free so the app can use it. */

export interface CatalogInput {
  agents: readonly { id: string; label: string; integration: boolean; note: string }[];
  languages: readonly { id: string; label: string; validation: string; architecture: boolean }[];
  capabilities: readonly {
    id: string;
    label: string;
    summary: string;
    requires: Readonly<Record<string, string>>;
    agents: readonly string[] | "any";
    languages: readonly string[] | "any";
    profiles: readonly string[];
    prerequisites: readonly string[];
    docs: string;
  }[];
}

export interface AdoptionCapabilityData {
  id: string;
  label: string;
  summary: string;
  agents: string[] | "any";
  languages: string[] | "any";
  profiles: string[];
  prerequisites: string[];
  /** The site route of its guide. */
  docs: string;
  /** Every required package version is recorded as published on npm. */
  released: boolean;
  /** What it needs, e.g. "@comforge/cli 0.20.0". */
  requires: string[];
}

export interface AdoptionData {
  agents: { id: string; label: string; integration: boolean; note: string }[];
  languages: { id: string; label: string; validation: string; architecture: boolean }[];
  capabilities: AdoptionCapabilityData[];
}
