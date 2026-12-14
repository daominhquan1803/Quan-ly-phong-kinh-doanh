import { prisma } from "@hoanggia/db";

type StampSource = { role: string; accessLevel: string; passwordHash: string };

/** Đổi vai trò, mức quyền hoặc mật khẩu thì dấu này đổi. Nằm trong JWT đã mã hoá, không trả ra client. */
export function userStamp(u: StampSource): string {
  return `${u.role}:${u.accessLevel}:${u.passwordHash.slice(-12)}`;
}

/** false = phiên không còn đúng: tài khoản bị khoá/xoá, đổi quyền, đổi mật khẩu, hoặc phiên tạo trước khi có dấu. */
export async function isSessionCurrent(token: Record<string, unknown>): Promise<boolean> {
  if (typeof token.id !== "string") return false;
  const user = await prisma.user.findUnique({
    where: { id: token.id },
    select: { active: true, role: true, accessLevel: true, passwordHash: true },
  });
  return !!user?.active && userStamp(user) === token.stamp;
}
