import { z } from "zod";

// 权限档位与协议版本（docs/plugins/extension-host.md §7.3、§17.3、§17.6、§17.7）。
// 档位是插件在清单里声明、用户授予的权限；能力表的每一行写它需要的档位（none 表示不需要授权）。
// 按插件的授权用于归因与防误用，不是安全边界：所有扩展在同一个进程里（§7.3）。

/**
 * 需要用户授权的档位。会话档位是一条链：fullAccess 包含 write，write 包含 read；
 * notifications（§18.1 H8）与会话档位互不覆盖。
 * sessions.fullAccess（§17.12，P3e）：插件申请把它项目里的会话切到完全访问（yolo），授权对话框单独写一行。
 */
export const EXTENSION_GRANTS = [
  "sessions.read",
  "sessions.write",
  "sessions.fullAccess",
  "notifications",
] as const;
export const extensionGrantSchema = z.enum(EXTENSION_GRANTS);
export type ExtensionGrant = z.infer<typeof extensionGrantSchema>;

/** 会话档位链，低到高（§17.12）：高档包含低档。 */
const SESSION_GRANT_CHAIN: readonly ExtensionGrant[] = [
  "sessions.read",
  "sessions.write",
  "sessions.fullAccess",
];

/** 会话档位：启用确认只看它们（§17.7）。 */
export function isSessionGrant(grant: ExtensionGrant): boolean {
  return SESSION_GRANT_CHAIN.includes(grant);
}

/** 能力表一行需要的档位。 */
export type CapabilityGrant = "none" | ExtensionGrant;

/** held 是否覆盖 needed：相同，或会话档位链上 held 不低于 needed（fullAccess ⊇ write ⊇ read）。 */
export function grantCovers(held: ExtensionGrant, needed: ExtensionGrant): boolean {
  if (held === needed) return true;
  const heldRank = SESSION_GRANT_CHAIN.indexOf(held);
  const neededRank = SESSION_GRANT_CHAIN.indexOf(needed);
  return heldRank >= 0 && neededRank >= 0 && heldRank > neededRank;
}

/** 一组档位是否覆盖 needed；none 恒为覆盖。 */
export function grantsCover(held: readonly ExtensionGrant[], needed: CapabilityGrant): boolean {
  return needed === "none" || held.some((grant) => grantCovers(grant, needed));
}

/** 去重并去掉被覆盖的档位，按 EXTENSION_GRANTS 的顺序返回最小集合：["sessions.read","sessions.write"] → ["sessions.write"]。 */
export function normalizeGrants(grants: readonly ExtensionGrant[]): ExtensionGrant[] {
  const unique = [...new Set(grants)];
  return EXTENSION_GRANTS.filter(
    (grant) =>
      unique.includes(grant) &&
      !unique.some((other) => other !== grant && grantCovers(other, grant)),
  );
}
