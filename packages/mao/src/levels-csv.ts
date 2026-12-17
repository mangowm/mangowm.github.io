import { isPlatform, type Platform } from "./platform.ts";
import { json } from "./responses.ts";

const HEADER = "user_id,xp";

export type LevelRow = {
  user_id: string;
  xp: number;
};

export type LevelsGateway = {
  importLevels(rows: [string, number][], platform: Platform): number | Promise<number>;
  exportLevels(platform: Platform): LevelRow[] | Promise<LevelRow[]>;
};

export async function importLevels(request: Request, gateway: LevelsGateway): Promise<Response> {
  const platform = platformFromRequest(request);
  if (!platform) return json({ error: "invalid platform" }, 400);

  const rows = parseCsv(await request.text());
  if (!rows.length) return json({ error: "no levels in CSV" }, 400);

  const imported = await gateway.importLevels(rows, platform);
  return json({ imported });
}

export async function exportLevels(request: Request, gateway: LevelsGateway): Promise<Response> {
  const platform = platformFromRequest(request);
  if (!platform) return json({ error: "invalid platform" }, 400);

  const rows = await gateway.exportLevels(platform);
  const lines = [HEADER];

  for (const row of rows) lines.push(`${row.user_id},${row.xp}`);

  return new Response(`${lines.join("\n")}\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="levels.csv"',
    },
  });
}

function platformFromRequest(request: Request): Platform | null {
  const platform = new URL(request.url).searchParams.get("platform");
  return isPlatform(platform) ? platform : null;
}

function parseCsv(text: string): [string, number][] {
  const rows: [string, number][] = [];

  for (const line of text.split(/\r?\n/)) {
    const [userId, xp] = line.split(",").map((value) => value.trim());
    if (!/^\d+$/.test(userId) || !/^\d+$/.test(xp)) continue;
    rows.push([userId, Number(xp)]);
  }

  return rows;
}
