import { MOVEMENT_ROLE_PAGES, type MovementRole } from "../config/navigation";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";

const BLURB: Record<MovementRole, string> = {
  PRODUCTION: "Production entries will be recorded here and feed the Production (In) column.",
  RECEIVING: "Received stock will be recorded here.",
  DELIVERY_OUT: "Outgoing deliveries will be recorded here.",
};

/// The landing page for the Production, Receiving and Delivery Out accounts. An empty shell on
/// purpose: it loads no stock and sends no data, and the server refuses these accounts every
/// route but their own sign-in endpoints (middleware/auth.ts, movementRoleMayCall). The entry
/// form comes with the endpoints it will need.
export function MovementRolePage({ role }: { role: MovementRole }) {
  const { user } = useAuth();
  const page = MOVEMENT_ROLE_PAGES[role];
  return (
    <div>
      <PageHeader title={page.title} />
      <div style={{ padding: "24px 4px", maxWidth: 560 }}>
        <p style={{ margin: "0 0 8px", fontWeight: 600 }}>{user ? `Signed in as ${user.name}.` : "Signed in."}</p>
        <p style={{ margin: 0, opacity: 0.8 }}>{BLURB[role]} Nothing is available on this page yet.</p>
      </div>
    </div>
  );
}
