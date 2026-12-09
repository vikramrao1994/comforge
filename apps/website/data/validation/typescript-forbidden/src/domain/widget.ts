import { findWidget } from "../storage/db";

export interface Widget {
  id: string;
  name: string;
}

export const load = (id: string) => findWidget(id);
