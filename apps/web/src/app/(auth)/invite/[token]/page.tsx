import { Suspense } from "react";
import { InviteAccept } from "./invite-accept";

// Token URL'de (useParams); cacheComponents açıkken önceden render sırasında
// bilinmediği için Suspense içinde.
export default function InvitePage() {
  return (
    <Suspense fallback={null}>
      <InviteAccept />
    </Suspense>
  );
}
