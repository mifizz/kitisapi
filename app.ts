import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { KitisAPI } from "./src/api";
import * as LECTURERS_FULL from "./lecturers_full.json";
import type { SourceType } from "./src/types";

const app = new Hono();
const api = await new KitisAPI().init();
app.use(cors());
app.use("/*", cors({ origin: "http://localhost:5173" }));

// --- routes ---

// /page/
app.get("/:page{(?:schd|recs)}/", async (c: Context) => {
  const page = c.req.param("page") ?? "schd",
    prefix = page === "schd" ? "s" : "r",
    [q_categorize, q_links, q_lang] = [
      c.req.query("categorize") === "1",
      c.req.query("links") === "1",
      c.req.query("lang") ?? "ru",
    ];

  const res: Record<any, unknown> = {};
  for (const src_type of ["group", "lecturer", "room"] as keyof typeof res) {
    if (q_categorize && q_links)
      res[src_type] = categorizeRecord(
        api.urls[`${prefix}_${src_type}`] ?? {},
        src_type,
      );
    else if (q_categorize)
      res[src_type] = categorizeList(
        Object.keys(api.urls[`${prefix}_${src_type}`] ?? {}) as string[],
        src_type,
      );
    else if (q_links) res[src_type] = api.urls[`${prefix}_${src_type}`];
    else res[src_type] = Object.keys(api.urls[`${prefix}_${src_type}`] ?? {});
  }
  return c.json(res);
});

// /page/src_type/
app.get(
  "/:page{(?:schd|recs)}/:src_type{(?:group|lecturer|room)}/",
  async (c: Context) => {
    const { page = "schd", src_type = "group" } = c.req.param(),
      prefix = page === "schd" ? "s" : "r",
      [q_categorize, q_links, q_lang] = [
        c.req.query("categorize") === "1",
        c.req.query("links") === "1",
        c.req.query("lang") ?? "ru",
      ];
    if (q_categorize && q_links)
      return c.json(
        categorizeRecord(
          api.urls[`${prefix}_${src_type}`] ?? {},
          src_type as SourceType,
        ),
      );
    else if (q_categorize)
      return c.json(
        categorizeList(
          Object.keys(api.urls[`${prefix}_${src_type}`] ?? []),
          src_type as SourceType,
        ),
      );
    else if (q_links) return c.json(api.urls[`${prefix}_${src_type}`]);
    else return c.json(Object.keys(api.urls[`${prefix}_${src_type}`] ?? []));
  },
);

// /page/src_type/source
app.get(
  "/:page{(?:schd|recs)}/:src_type{(?:group|lecturer|room)}/:source",
  async (c: Context) => {
    const { page = "schd", src_type = "group", source = "" } = c.req.param(),
      prefix = page === "schd" ? "s" : "r",
      [q_lang] = [c.req.query("lang") ?? "ru"];
    const func =
      prefix === "s" ? api.getSchedule.bind(api) : api.getRecords.bind(api);
    return c.json(await func(src_type as SourceType, source));
  },
);

// /status
app.get("/status", async (c: Context) => {
  const [q_lang] = [c.req.query("lang") ?? "ru"];
  return c.json(await api.getStatus());
});

// root
app.get("/", async (c: Context) => {
  const OUTPUT = {
    message: "docs (will be) available at https://shkitis.ru/api",
    available_methods: {
      "/status": {
        example_output: {
          status: 200,
          text: "OK",
          elapsed: 67,
        },
      },
      "/{schd OR recs}/": {
        queries: {
          // categorize: {
          //   optional: true,
          //   type: "boolean",
          //   example: "/schd/?categorize=1",
          // },
          links: {
            optional: true,
            type: "boolean",
            example: "/recs/?links=1",
          },
        },
        examples: ["/schd/", "/recs/", "/schd/?links=1"],
      },
      "/{schd OR recs}/{group OR lecturer OR room}/": {
        queries: {
          // categorize: {
          //   optional: true,
          //   type: "boolean",
          //   example: "/schd/?categorize=1",
          // },
          links: {
            optional: true,
            type: "boolean",
            example: "/recs/?links=1",
          },
        },
        examples: ["/schd/group/", "/recs/lecturer/", "/schd/room/?links=1"],
      },
      "/{schd OR recs}/{group OR lecturer OR room}/{SOURCE}": {
        examples: [
          "/schd/group/исп24-1",
          "/recs/lecturer/Шевченко П.С.",
          "/schd/room/301%2F1",
        ],
        note: "Slashes in sources must be URLencoded with %2F, otherwise you get 404",
      },
    },
  };
  return c.json(OUTPUT);
});

// --- helpers ---

const SourcePrefixes: Record<SourceType, Record<string, string[]>> = {
  // group: {
  //   Строительство: ["сод", "с", "умд", "имс"],
  //   "Информационные системы": ["са", "иса", "исп", "исс", "иср", "рки"],
  //   "Сварка/Мебель": ["св", "м"],
  // },
  // lecturer: {
  //   Математика: ["подгорных о.а.", "шевченко п.с."],
  //   Информатика: ["линник о.в.", "дрёмов а.в."],
  // },
  group: {},
  lecturer: {},
  room: {},
};
const CategoryRegex = {
  group: "^{{prefix}}[\\d\\s]",
  lecturer: "^{{prefix}}$",
  room: "^{{prefix}}$",
};

function categorizeList(
  list: string[],
  src_type: SourceType,
): Record<string, string[]> {
  return list.reduce((r: Record<string, string[]>, val: string) => {
    const cat = findCategory(val, src_type) ?? "";
    r[cat] ??= [];
    r[cat].push(val);
    return r;
  }, {});
}
function categorizeRecord(
  rec: Record<string, string>,
  src_type: SourceType,
): Record<string, Record<string, string>> {
  const list = categorizeList(Object.keys(rec), src_type);
  const res: Record<string, Record<string, string>> = {};
  for (const [cat, values] of Object.entries(list)) {
    res[cat] = Object.fromEntries(
      values.map((val) => {
        return [val, rec[val] ?? ""];
      }),
    );
  }
  return res;
}
function findCategory(value: string, src_type: SourceType): string | undefined {
  for (const [cat, prefs] of Object.entries(SourcePrefixes[src_type])) {
    const match = prefs.some((pref) => {
      return value
        .toLowerCase()
        .match(new RegExp(CategoryRegex[src_type].replace("{{prefix}}", pref)));
    });
    if (match) return cat;
  }
  return undefined;
}

export default {
  fetch: app.fetch,
  port: 8004,
};
