import { urls } from "../config.json";

export type UrlAlias = keyof typeof urls;
export type SourceType = "group" | "lecturer" | "room";
export type Bells = Record<"common" | "monday", Record<number, string>>;
export type KitisResponse =
  | ResponseSchedule
  | ResponseRecords
  | ResponseJournal;

export interface Lesson {
  number: number;
  bells: string;
  subgroup: number;
  name?: string;
  lecturer?: string;
  group?: string;
  room?: string;
}
export interface Day {
  date: string;
  weekday: string;
  lessons: Lesson[];
}
export interface KitisRecord {
  number: number;
  lecturer: string;
  group: string;
  subgroup: number;
  name: string;
  journal_number: number;
  lesson_type: string;
  hours: {
    semester: {
      total: number;
      planned: number;
      actual: number;
      remaining: number;
    };
    week: {
      planned: number;
      actual: number;
    };
  };
  end_date: string;
  progress: number;
}
export interface JournalRecord {
  number: number;
  date: string;
  lesson_number: number;
  group: string;
  subgroup: number;
  lecturer: string;
  room: string;
}

export interface ResponseStatus {
  status: number;
  text: string;
  elapsed: number;
}
export interface ResponseSchedule {
  source_type: SourceType;
  source: string;
  last_modified: number; // unix timestamp in seconds
  days: Day[];
}
export interface ResponseRecords {
  source_type: SourceType;
  source: string;
  last_modified: number; // unix timestamp in seconds
  records: KitisRecord[];
}
export interface ResponseJournal {
  journal_number: number;
  lesson_name: string;
  date: string;
  last_modified: number; // unix timestamp in seconds
  records: JournalRecord[];
}

export interface KitisDBobject {
  days: Record<string, KitisDBgroup>;
}
export type KitisDBgroup = Record<string, KitisDBlesson[]>;
export interface KitisDBlesson {
  num: number;
  sub: number;
  lect: string;
  name: string;
  room: string;
}
