import { json } from "./responses.ts";

const HEADER = "user_id,xp";

export type LevelRow = {
  user_id: string;
  xp: number;
};

export type LevelsGateway = {
  importLevels(rows: [string, number][]): number | Promise<number>;
  exportLevels(): LevelRow[] | Promise<LevelRow[]>;
};

export async function importLevels(request: Request, gateway: LevelsGateway): Promise<Response> {
  const rows = parseCsv(await request.text());
  if (!rows.length) return json({ error: "no levels in CSV" }, 400);

  const imported = await gateway.importLevels(rows);
  return json({ imported });
}

export async function exportLevels(gateway: LevelsGateway): Promise<Response> {
  const rows = await gateway.exportLevels();
  const lines = [HEADER];

  for (const row of rows) lines.push(`${row.user_id},${row.xp}`);

  return new Response(`${lines.join("\n")}\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="levels.csv"',
    },
  });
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
