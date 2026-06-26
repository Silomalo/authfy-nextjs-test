import { NextResponse, type NextRequest } from "next/server";
import { proxy as authyProxy } from "authfy/next/auto";

// Next.js 16 replaced middleware.ts with proxy.ts. authyProxy decides whether
// the access token should be silently refreshed; null means "continue".
export function proxy(request: NextRequest) {
  return authyProxy(request) ?? NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
