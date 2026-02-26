import iconv from "iconv-lite";
import * as chr from "cheerio";
import { existsSync, readFileSync } from "fs";

import * as config from "../config.json";
import type {
  UrlAlias,
  SourceType,
  Lesson,
  Day,
  KitisRecord,
  ResponseSchedule,
  ResponseRecords,
  Bells,
  ResponseStatus,
  ResponseJournal,
  JournalRecord,
} from "../src/types";

class WebHelper {
  static getUrl(alias: string): string {
    if (alias in config.urls)
      return config.urls.root + config.urls[alias as UrlAlias];
    return "";
  }

  static parseLastModified(raw: string): number {
    const regex = /Обновлено: (\d{2})\.(\d{2})\.(\d{4}) в (\d{2}):(\d{2})\./;
    const m = raw.match(regex);
    if (m === null || m.length < 5) return 0;
    const iso = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00+02:00`;
    return Math.floor(Date.parse(iso) / 1000);
  }

  // HTML
  static decodeHTML(buffer: Buffer): string {
    const html = buffer.toString("utf-8");
    if (html.includes(`charset=windows-1251"`))
      return iconv.decode(buffer, "win1251");
    return html;
  }
  static async fetchHTML(
    url: string,
    timeout: number = 5000,
  ): Promise<string | undefined> {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    if (!r.ok) return;
    const buffer = Buffer.from(await r.arrayBuffer());
    return this.decodeHTML(buffer);
  }
  static async downloadHTML(
    url: string,
    local_path: string,
    timeout: number = 5000,
  ): Promise<boolean> {
    const html = await this.fetchHTML(url, timeout);
    if (!html) return false;
    Bun.write(
      local_path,
      html.replace("charset=windows-1251", "charset=utf-8"),
      { createPath: true },
    );
    return true;
  }

  // $ - CheerioAPI
  static parse$(html: string): chr.CheerioAPI {
    return chr.load(html.replace(/<br\s*\/?>/gi, "\\n")); // replace all <br> tags with fake "\n"
  }
  static async fetch$(
    url: string,
    timeout: number = 5000,
  ): Promise<chr.CheerioAPI | undefined> {
    const html = await this.fetchHTML(url, timeout);
    if (!html) return;
    return this.parse$(html);
  }

  // local machine alternatives to previous HTML and $ functions
  static fetchHTMLfromFile(local_path: string): string | undefined {
    if (!existsSync(local_path)) return;
    return readFileSync(local_path, { encoding: "utf-8" });
  }
  static parse$fromFile(local_path: string): chr.CheerioAPI | undefined {
    const html = this.fetchHTMLfromFile(local_path);
    if (!html) return;
    return this.parse$(html);
  }
}

const SOURCE_TYPES: Record<string, string> = {
  Группа: "group",
  Преподаватель: "lecturer",
  Аудитория: "room",
};
const WEEKDAYS: Record<string, string> = {
  Пн: "Понедельник",
  Вт: "Вторник",
  Ср: "Среда",
  Чт: "Четверг",
  Пт: "Пятница",
  Сб: "Суббота",
  Вс: "Воскресенье",
};
export class KitisAPI {
  // private BASE_URLS: Record<string, string> = config.urls;
  public BELLS: Bells = config.bells;
  public urls: Record<string, Record<string, string>> = {};
  private SECOND_ROV: Lesson = {
    number: -1,
    bells: this.BELLS.monday[-1] ?? "15:20-15:50",
    subgroup: 0,
    name: "Разговоры о важном",
  };

  constructor() {}
  async init(): Promise<KitisAPI> {
    await this.parseLinksAll();
    return this;
  }

  // link parsers
  private async parseLinksFromPage(
    alias: string,
  ): Promise<Record<string, string> | undefined> {
    if (config.urls[alias as UrlAlias] === undefined) return;
    const $ = await WebHelper.fetch$(WebHelper.getUrl(alias));
    if (!$) return;

    const map: Record<string, string> = {};
    $("a.z0").each((_, a) => {
      const source = $(a).text().trim();
      const path = $(a).attr("href")?.trim();
      if (!source || !path) return;
      map[source] = config.urls.root + "/" + path;
    });
    return map;
  }
  private async parseLinksAll(): Promise<void> {
    await Promise.all(
      Object.entries(config.urls)
        .filter(([key]) => key.match(/^[sr]_/)) // match aliases that start with s_ or r_ (schedule or records)
        .map(async ([key]) => {
          this.urls[key] = (await this.parseLinksFromPage(key)) ?? {};
        }),
    );
  }
  // get link using case insensitive key
  private getLinkInsensitive(
    page: "schedule" | "records",
    source_type: string,
    source: string,
  ): string {
    const [, value] =
      Object.entries(this.urls[`${page.at(0)}_${source_type}`] ?? {}).find(
        ([k]) => k.toLowerCase() === source.toLowerCase(),
      ) ?? [];
    return value ?? "";
  }

  // info parsers
  // status
  private async parseStatus(timeout: number = 5000): Promise<ResponseStatus> {
    const start = Date.now();
    try {
      const r = await fetch(WebHelper.getUrl("index"), {
        signal: AbortSignal.timeout(timeout),
      });
      const elapsed = Date.now() - start;
      return {
        status: r.status,
        text: r.statusText,
        elapsed,
      };
    } catch {
      return {
        status: 500,
        text: "Service unavailable",
        elapsed: timeout,
      };
    }
  }
  // schedule
  private parseSchedule($: chr.CheerioAPI): ResponseSchedule | undefined {
    const last_modified = WebHelper.parseLastModified(
        $("div.ref").text().trim(),
      ),
      h1 = $("h1").text(),
      match = h1.match(/([^:]+): ([^$]+)/),
      [, source_type, source] = match ?? [],
      days: Day[] = [];
    if (!source_type || !source) return;
    let day: Day | undefined,
      date: string | undefined,
      weekday: string | undefined,
      lesson_number = 0;

    $("table.inf > tbody > tr")
      .slice(2)
      .each((_, ch_tr) => {
        const ch_td = $(ch_tr).find("td"); // ch_ stands for cheerio element
        let start_index = 0;
        const text0 = $(ch_td[0]).text().trim();
        // check if first td is date
        if (
          (!text0.includes(":") || text0.match(/\d{2}\.\d{2}\.\d{4}/)) &&
          text0.length > 1
        ) {
          start_index = 1;
          [date, weekday] = text0.split("\\n");
          if (day) {
            if (day.weekday === "Понедельник") {
              let lesson2_index = -1,
                lesson6_index = -1;
              day.lessons.forEach((l, i) => {
                if (l.number === 2) lesson2_index = i;
                else if (l.number === 6) lesson6_index = i;
              });
              // check if there is 6th lesson and put РоВ (разговоры о важном) before it
              if (lesson2_index === -1 && lesson6_index > -1)
                day.lessons.splice(lesson6_index, 0, {
                  ...day.lessons[0],
                  ...this.SECOND_ROV,
                });
              // remove first РОВ if no 2nd lesson
              if (lesson2_index === -1) day.lessons.shift();
            }
            // push day in days array
            days.push(day);
          }
          day = {
            date: date ?? "01.01.1970",
            weekday: WEEKDAYS[weekday ?? "Чт"] ?? "--",
            lessons: [],
          };
        }
        // td is lesson without date
        else if (ch_td.length >= 2) start_index = 0;
        // td is useless
        else return;
        if (ch_td.length < start_index + 2) return;

        lesson_number = parseInt($(ch_td[start_index]).text().at(0) ?? "0");
        ch_td.slice(start_index + 1).each((i, ch_td_a) => {
          if (!$(ch_td_a).text().trim()) return;
          const ch_a = $(ch_td_a).children().toArray();
          // get text from "z1", "z2" and "z3"
          const zoo = Object.fromEntries(
            ["z1", "z2", "z3"].map((z) => [
              z,
              ch_a
                .filter((a) => $(a).hasClass(z))
                .map((a) => $(a).text().trim())
                .join(", "),
            ]),
          );
          const z_mapping = {
            group: { name: zoo.z1, room: zoo.z2, lecturer: zoo.z3 },
            lecturer: { name: zoo.z3, room: zoo.z2, group: zoo.z1 },
            room: { name: zoo.z3, group: zoo.z2, lecturer: zoo.z1 },
          };
          const subgroup = ch_td.length > start_index + 2 ? i + 1 : 0;
          const lesson: Lesson = {
            number: lesson_number,
            bells:
              (weekday === "Пн"
                ? this.BELLS.monday[lesson_number]
                : this.BELLS.common[lesson_number]) ?? "00:00-00:00",
            subgroup,
            ...z_mapping[SOURCE_TYPES[source_type] as keyof typeof z_mapping],
          };
          if (lesson.name) lesson.name = lesson.name.replace(/\s*\(\d+\)/, "");
          if (day) day.lessons.push(lesson);
        });
      });
    if (day) days.push(day);
    return {
      source_type: SOURCE_TYPES[source_type] as SourceType,
      source,
      last_modified,
      days,
    };
  }
  // records
  private parseRecords($: chr.CheerioAPI): ResponseRecords | undefined {
    const last_modified = WebHelper.parseLastModified(
        $("div.ref").text().trim(),
      ),
      h1 = $("h1").text(),
      match = h1.match(/([^:]+): ([^$]+)/),
      [, source_type, source] = match ?? [],
      records: KitisRecord[] = [];
    if (!source_type || !source) return;

    $("table.inf > tbody > tr")
      .slice(1)
      .each((_, ch_tr) => {
        const ch_td = $(ch_tr).find("td");
        records.push({
          number: parseInt($(ch_td[0]).text().replace(".", "")),
          lecturer: $(ch_td[1]).text(),
          group: $(ch_td[2]).text(),
          subgroup: parseInt($(ch_td[3]).text()),
          name: $(ch_td[4])
            .text()
            .replace(/\s*\(\d+\)/, ""),
          journal_number: parseInt(
            $(ch_td[4])
              .find("a")
              .attr("href")
              ?.match(/j(\d+)\.htm/)?.[1] ?? "-1",
          ),
          lesson_type: $(ch_td[5]).text(),
          hours: {
            semester: {
              total: parseFloat($(ch_td[6]).text().replace(",", ".")),
              planned: parseFloat($(ch_td[7]).text().replace(",", ".")),
              actual: parseFloat($(ch_td[8]).text().replace(",", ".")),
              remaining: parseFloat($(ch_td[9]).text().replace(",", ".")),
            },
            week: {
              planned: parseFloat($(ch_td[10]).text().replace(",", ".")),
              actual: parseFloat($(ch_td[11]).text().replace(",", ".")),
            },
          },
          end_date: $(ch_td[12]).text(),
          progress: parseFloat(
            $($(ch_td[13]).find("img")[0])?.attr("alt")?.replace(",", ".") ??
              "0.0",
          ),
        });
      });
    return {
      source_type: SOURCE_TYPES[source_type] as SourceType,
      source,
      last_modified,
      records,
    };
  }
  // journal
  private parseJournal($: chr.CheerioAPI): ResponseJournal | undefined {
    const last_modified = WebHelper.parseLastModified(
        $("div.ref").text().trim(),
      ),
      lesson_name = $("li.zgr")
        .text()
        .trim()
        .replace(/\s*\(\d+\)/, ""),
      date = $("li.zgr").next().text().trim(),
      records: JournalRecord[] = [];
    if (!lesson_name) return;

    $("table.inf > tbody > tr")
      .slice(1)
      .each((_, ch_tr) => {
        const ch_td = $(ch_tr).find("td");
        records.push({
          number: parseInt($(ch_td[0]).text().replace(".", "")),
          date: $(ch_td[1]).text(),
          lesson_number: parseInt($(ch_td[2]).text()),
          group: $(ch_td[3]).text(),
          subgroup: parseInt($(ch_td[4]).text()),
          lecturer: $(ch_td[5]).text(),
          room: $(ch_td[6]).text(),
        });
      });
    return {
      journal_number: 0,
      lesson_name,
      date,
      last_modified,
      records,
    };
  }

  // info wrappers
  // status
  public async getStatus(): Promise<ResponseStatus> {
    return await this.parseStatus();
  }
  // schedule
  public async getSchedule(
    source_type: SourceType,
    source: string,
  ): Promise<ResponseSchedule | undefined> {
    const url = this.getLinkInsensitive("schedule", source_type, source);
    if (!url) return;
    const $ = await WebHelper.fetch$(url);
    if (!$) return;
    return this.parseSchedule($);
  }
  // records
  public async getRecords(
    source_type: SourceType,
    source: string,
  ): Promise<ResponseRecords | undefined> {
    const url = this.getLinkInsensitive("records", source_type, source);
    if (!url) return;
    const $ = await WebHelper.fetch$(url);
    if (!$) return;
    return this.parseRecords($);
  }
  // journal
  public async getJournal(
    journal_number: number,
  ): Promise<ResponseJournal | undefined> {
    const url = `${config.urls.root}/j${journal_number}.htm`;
    const $ = await WebHelper.fetch$(url);
    if (!$) return;
    const res = this.parseJournal($);
    if (!res) return;
    return { ...res, journal_number };
  }
}

const api = await new KitisAPI().init();
export default api;

if (require.main === module) {
  // const api = new KitisAPI();
  // console.log(await api.parseStatus(500));
  // console.log(await api.getSchedule("group", "ИСп24-1"));
  // console.log(await api.getRecords("group", "ИСп24-1"));
  // console.log(await api.getJournal(573));
  console.log(await api.getJournal(559));
  // console.log(JSON.stringify(await api.getSchedule("group", "исп24-1"), null, 2));
}
