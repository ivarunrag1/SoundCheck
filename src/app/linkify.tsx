// Renders text with Stripe Checkout links made clickable (agents return them as plain URLs).
export function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/checkout\.stripe\.com\/\S+)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("https://checkout.stripe.com/") ? (
          <a key={i} href={p} className="button small-link">
            Open Stripe Checkout
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}
