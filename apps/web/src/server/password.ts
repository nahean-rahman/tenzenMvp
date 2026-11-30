// Better Auth's password hash (scrypt `salt:key`), for server code that creates credential accounts directly
// (staff invitations in M1, API tests). Never log the input.
export { hashPassword, verifyPassword } from "better-auth/crypto";
