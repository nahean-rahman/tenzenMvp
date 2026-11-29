// AUTH-01 … AUTH-11: Better Auth, wrapped with Tenzen's session, lockout, audit and validation rules.
import { handleAuthRequest } from "@/server/auth-handler";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => handleAuthRequest(req);
export const POST = (req: Request) => handleAuthRequest(req);
