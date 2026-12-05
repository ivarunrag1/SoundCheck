import { getDb, listComposers, listTracks } from "@/lib/db";
import { channelLabel, territoryName } from "@/lib/format";
import { DURATION_MULTIPLIER, MAX_REPEAT_DISCOUNT_PCT, PRICE_TABLE, TERRITORY_MULTIPLIER, dollars } from "@/lib/pricing";
import { CHANNELS } from "@/lib/types";
import { PageHeader } from "../ui";

export const dynamic = "force-dynamic";

export default async function CataloguePage() {
  const db = await getDb();
  const tracks = await listTracks(db);
  const composers = new Map((await listComposers(db)).map((c) => [c.id, c]));

  return (
    <>
      <PageHeader
        eyebrow="Catalogue"
        title="Indian composers, cleared for agencies"
        meta={`${tracks.length} tracks from ${composers.size} composers with written permission on file. Demo catalogue: fictional composers, generated test tones.`}
      />

      {tracks.length === 0 ? (
        <p className="empty">
          No tracks yet. Run <code>npm run seed</code>.
        </p>
      ) : (
        <div className="track-grid">
          {tracks.map((t) => {
            const c = composers.get(t.composerId)!;
            return (
              <article key={t.id} className="track-card">
                <div className="track-top">
                  <div>
                    <h3>{t.title}</h3>
                    <div className="hint">
                      {c.name} · {c.city}
                    </div>
                  </div>
                  <span className="bpm">{t.bpm} BPM</span>
                </div>
                <div className="chips">
                  <span className="chip mood">{t.mood}</span>
                  {t.tags.map((tag) => (
                    <span key={tag} className="chip">
                      {tag}
                    </span>
                  ))}
                </div>
                <audio controls preload="none" src={`/api/tracks/${t.id}/preview`} />
                <div className="permits">
                  <span className="hint">Licensable for</span>
                  <div className="chips">
                    {c.permission.channels.map((ch) => (
                      <span key={ch} className={`chip ch-${ch}`}>
                        {channelLabel(ch)}
                      </span>
                    ))}
                  </div>
                  <span className="hint">{c.permission.territories.map(territoryName).join(", ")}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="section-head">
        <h2>Price table</h2>
        <span className="hint">Example values · one country, up to 3 months</span>
      </div>
      <div className="grid2">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Use</th>
                <th className="num">List</th>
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
                    <td className="num muted">{dollars(p.floorCents)}</td>
                    <td className="num muted">{dollars(p.ceilingCents)}</td>
                    <td>{p.requiresHuman ? <span className="pill pending_human">Human</span> : <span className="pill released">Automatic</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="panel multipliers">
          <h3>Wider and longer costs more</h3>
          <div className="mult-row">
            <span className="hint">Territory</span>
            <span>One country ×{TERRITORY_MULTIPLIER.country}</span>
            <span>EU ×{TERRITORY_MULTIPLIER.EU}</span>
            <span>Worldwide ×{TERRITORY_MULTIPLIER.WORLD}</span>
          </div>
          <div className="mult-row">
            <span className="hint">Duration</span>
            {Object.entries(DURATION_MULTIPLIER).map(([m, x]) => (
              <span key={m}>
                {m} mo ×{x}
              </span>
            ))}
          </div>
          <p className="hint">
            Repeat agencies get up to {MAX_REPEAT_DISCOUNT_PCT}% off. TV, film, exclusive and political uses are always approved and priced by
            a person.
          </p>
        </div>
      </div>
    </>
  );
}
