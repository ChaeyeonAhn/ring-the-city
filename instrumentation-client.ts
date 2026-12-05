import { initTracking } from "./app/track";

try {
  initTracking();
} catch {
  // analytics must never break the piece
}
