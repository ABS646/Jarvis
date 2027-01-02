import { Inngest } from "inngest";

// Shared client module avoids importing worker code into database helpers.
export const inngest = new Inngest({ id: "velto-ai" });
