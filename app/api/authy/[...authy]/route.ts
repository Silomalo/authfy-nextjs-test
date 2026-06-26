// The ONLY server file needed in the full-auto method.
// Handles /api/authy/start, /callback, /refresh, /logout, /session — config is
// read from .env by authfy/next/auto.
export { GET, POST } from "authfy/next/auto";
