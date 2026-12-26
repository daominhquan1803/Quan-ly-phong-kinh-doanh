import { describe, expect, it } from "vitest";
import { groupWarnings, type Warning, type WarningUser } from "./warnings-shared";

const user = (id: string, role = "SALES"): WarningUser => ({ id, name: id, role, zaloLinked: false });
const w = (userId: string | null, kind: Warning["kind"], weight = 0): Warning => ({ userId, kind, weight, text: `${kind}${weight}`, href: "/" });

describe("groupWarnings", () => {
  const { cards, ok } = groupWarnings(
    [w("a", "defect"), w("a", "defect"), w("b", "debt", 1), w("b", "debt", 5), w(null, "task"), w("gone", "task")],
    [user("a"), user("b"), user("c"), user("boss", "ADMIN")]
  );

  it("người nhiều việc gấp xếp trước, chưa gán xuống cuối", () => {
    expect(cards.map((c) => c.userId)).toEqual(["b", "a", null]);
    expect(cards[0].urgent).toBe(2);
    expect(cards[2].total).toBe(2); // không gán + người đã nghỉ
  });

  it("nặng xếp trước trong cùng loại, NVKD không cảnh báo vào ok", () => {
    expect(cards[0].groups[0].items.map((i) => i.weight)).toEqual([5, 1]);
    expect(ok).toEqual(["c"]);
  });

  it("tin nhắc chỉ kê 3 dòng mỗi loại", () => {
    const [card] = groupWarnings([1, 2, 3, 4, 5].map((n) => w("a", "care", n)), [user("a")]).cards;
    expect(card.message).toContain("(5)");
    expect(card.message).toContain("và 2 mục nữa");
  });
});
