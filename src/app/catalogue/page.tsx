import { getDb, listComposers, listTracks } from "@/lib/db";
import { DURATION_MULTIPLIER, MAX_REPEAT_DISCOUNT_PCT, PRICE_TABLE, TERRITORY_MULTIPLIER, dollars } from "@/lib/pricing";
import { CHANNELS } from "@/lib/types";

export const dynamic = "force-dynamic";

export default function CataloguePage() {
  const db = getDb();
  const tracks = listTracks(db);
  const composers = new Map(listComposers(db).map((c) => [c.id, c]));

  return (
    <>
      <h1>Catalogue</h1>
      <p className="muted">Sample catalogue: fictional composers, generated test-tone tracks.</p>
      <p className="notice">
        The licence check relies on the media plan you supply. It cannot see where a video is published later.
      </p>

      {tracks.length === 0 ? (
        <p>
          No tracks yet. Run <code>npm run seed</code>.
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Track</th>
                <th>Composer</th>
                <th>Mood</th>
                <th className="num">BPM</th>
                <th>Permitted uses</th>
                <th>Preview</th>
              </tr>
            </thead>
            <tbody>
              {tracks.map((t) => {
                const c = composers.get(t.composerId);
                return (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.title}</strong>
                      <div className="muted">{t.tags.join(", ")}</div>
                    </td>
                    <td>
                      {c?.name}
                      <div className="muted">{c?.city}</div>
                    </td>
                    <td>{t.mood}</td>
                    <td className="num">{t.bpm}</td>
                    <td>
                      {c?.permission.channels.map((ch) => PRICE_TABLE[ch].label).join(", ")}
                      <div className="muted">{c?.permission.territories.join(", ")}</div>
                    </td>
                    <td>
                      <audio controls preload="none" src={`/api/tracks/${t.id}/preview`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <h2>Price table</h2>
      <p className="muted">Example values. One country, up to 3 months. TV and film always go to a human for approval.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Use</th>
              <th className="num">Base</th>
              <th className="num">Floor</th>
              <th className="num">Ceiling</th>
              <th>Approval</th>
            </tr>
          </thead>
          <tbody>
            {CHANNELS.map((ch) => {
              const p = PRICE_TABLE[ch];
              return (
                <tr key={ch}>
                  <td>{p.label}</td>
                  <td className="num">{dollars(p.baseCents)}</td>
                  <td className="num">{dollars(p.floorCents)}</td>
                  <td className="num">{dollars(p.ceilingCents)}</td>
                  <td>{p.requiresHuman ? "Human" : "Automatic"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Territory: country ×{TERRITORY_MULTIPLIER.country}, EU ×{TERRITORY_MULTIPLIER.EU}, worldwide ×
        {TERRITORY_MULTIPLIER.WORLD}. Duration:{" "}
        {Object.entries(DURATION_MULTIPLIER)
          .map(([m, x]) => `${m} months ×${x}`)
          .join(", ")}
        . Repeat agencies: up to {MAX_REPEAT_DISCOUNT_PCT}% off. Exclusive and political uses go to a human.
      </p>
    </>
  );
}
