import { describe, expect, it } from "vitest";
import {
  compareIssues,
  dropColumns,
  findColumn,
  isStatus,
  moveCard,
  neighbors,
  toColumns,
  upsertIssue,
  type Columns,
} from "./board";
import { issueKey, issuePath, projectPath, type Issue } from "./projects";

function issue(id: string, status: Issue["status"], rank: string): Issue {
  return {
    id,
    projectId: "p",
    number: 1,
    title: id,
    description: null,
    status,
    priority: "none",
    assigneeId: null,
    rank,
    createdById: "u",
    createdAt: "",
    updatedAt: "",
    closedAt: null,
    labelIds: [],
  };
}

const empty: Columns = {
  backlog: [],
  todo: [],
  in_progress: [],
  in_review: [],
  done: [],
};

describe("toColumns / compareIssues", () => {
  it("görevleri sütunlara rank sırasıyla dağıtır", () => {
    const columns = toColumns([
      issue("c", "backlog", "k"),
      issue("x", "done", "V"),
      issue("a", "backlog", "F"),
      issue("b", "backlog", "V"),
    ]);

    expect(columns).toEqual({
      ...empty,
      backlog: ["a", "b", "c"],
      done: ["x"],
    });
  });

  it("rank'ı karakter kodu sırasıyla karşılaştırır (büyük harf küçükten önce, COLLATE C gibi)", () => {
    const columns = toColumns([
      issue("kucuk", "todo", "a"),
      issue("buyuk", "todo", "B"),
      issue("rakam", "todo", "9"),
    ]);

    expect(columns.todo).toEqual(["rakam", "buyuk", "kucuk"]);
  });

  it("sütun sırası rank'tan önce gelir", () => {
    expect(
      compareIssues(issue("a", "todo", "0"), issue("b", "backlog", "z")),
    ).toBeGreaterThan(0);
  });
});

describe("moveCard", () => {
  const columns: Columns = { ...empty, backlog: ["a", "b", "c"], todo: ["x"] };

  it("sütun içinde yer değiştirir", () => {
    expect(moveCard(columns, "c", "backlog", 0).backlog).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("başka sütuna taşır", () => {
    const moved = moveCard(columns, "b", "todo", 1);

    expect(moved.backlog).toEqual(["a", "c"]);
    expect(moved.todo).toEqual(["x", "b"]);
  });

  it("taşınan dizi yeni: eski durum değişmez", () => {
    moveCard(columns, "a", "todo", 0);

    expect(columns.backlog).toEqual(["a", "b", "c"]);
    expect(columns.todo).toEqual(["x"]);
  });

  it("taşma index'i sona, negatif başa", () => {
    expect(moveCard(columns, "a", "todo", 99).todo).toEqual(["x", "a"]);
    expect(moveCard(columns, "a", "todo", -1).todo).toEqual(["a", "x"]);
  });

  it("findColumn kartın sütununu bulur, yoksa undefined", () => {
    expect(findColumn(columns, "x")).toBe("todo");
    expect(findColumn(columns, "yok")).toBeUndefined();
  });
});

describe("neighbors", () => {
  it.each([
    [["a", "b", "c"], "b", { afterId: "a", beforeId: "c" }],
    [["a", "b", "c"], "a", { afterId: null, beforeId: "b" }],
    [["a", "b", "c"], "c", { afterId: "b", beforeId: null }],
    [["a"], "a", { afterId: null, beforeId: null }],
  ])("%j içinde %s", (column, id, expected) => {
    expect(neighbors(column, id)).toEqual(expected);
  });
});

describe("upsertIssue", () => {
  it("güncel görevi yerine koyar ve yeniden sıralar", () => {
    const list = [issue("a", "backlog", "F"), issue("b", "backlog", "V")];

    const result = upsertIssue(list, issue("a", "todo", "V"));

    expect(result.map((i) => [i.id, i.status])).toEqual([
      ["b", "backlog"],
      ["a", "todo"],
    ]);
  });

  it("yeni görevi ekler", () => {
    expect(upsertIssue([], issue("a", "todo", "V"))).toHaveLength(1);
  });
});

describe("isStatus", () => {
  it("sütun ID'lerini görev ID'lerinden ayırır", () => {
    expect(isStatus("todo")).toBe(true);
    expect(isStatus("2b1f-uuid")).toBe(false);
  });
});

describe("yol ve anahtar yardımcıları", () => {
  it("issueKey", () => {
    expect(issueKey("WEB", 12)).toBe("WEB-12");
  });

  it.each([
    [projectPath, "/projects/"],
    [issuePath, "/issues/"],
  ])("bozuk ID tek bir segmentte kalır", (fn, prefix) => {
    for (const bad of ["..", ".", "../auth/logout?x=", "a/b#c"]) {
      const url = new URL(fn(bad), "http://api");
      expect(url.pathname.startsWith(prefix)).toBe(true);
      expect(url.pathname.split("/")).toHaveLength(3);
      expect(url.search + url.hash).toBe("");
    }
  });
});

// Faz 2 faz sonu: saf fonksiyonların kenarları.
describe("board edge cases", () => {
  it("toColumns of an empty list has all five columns empty", () => {
    expect(toColumns([])).toEqual(empty);
  });

  it("toColumns does not mutate (reorder) the input array", () => {
    const list = [issue("b", "todo", "V"), issue("a", "backlog", "F")];
    const copy = [...list];

    toColumns(list);

    expect(list).toEqual(copy);
  });

  it("compareIssues returns 0 for the same status and rank", () => {
    expect(
      compareIssues(issue("a", "todo", "V"), issue("b", "todo", "V")),
    ).toBe(0);
  });

  it("a rank that is a prefix of another sorts first ('a' < 'aV')", () => {
    const columns = toColumns([
      issue("uzun", "todo", "aV"),
      issue("kisa", "todo", "a"),
    ]);
    expect(columns.todo).toEqual(["kisa", "uzun"]);
  });

  it("moveCard into an empty column", () => {
    const columns: Columns = { ...empty, backlog: ["a", "b"] };

    const moved = moveCard(columns, "a", "done", 0);

    expect(moved.backlog).toEqual(["b"]);
    expect(moved.done).toEqual(["a"]);
  });

  it("moveCard within the same column uses the index after removal", () => {
    // [a,b,c] içinden a çıkar → [b,c]; index 2 = sona.
    const columns: Columns = { ...empty, backlog: ["a", "b", "c"] };

    expect(moveCard(columns, "a", "backlog", 2).backlog).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(moveCard(columns, "a", "backlog", 0).backlog).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("moveCard of an unknown card inserts it into the target without duplicating", () => {
    const columns: Columns = { ...empty, todo: ["x"] };

    const moved = moveCard(columns, "yeni", "todo", 1);

    expect(moved.todo).toEqual(["x", "yeni"]);
    expect(Object.values(moved).flat()).toHaveLength(2);
  });

  it("moveCard leaves untouched columns referentially equal and never duplicates a card", () => {
    const columns: Columns = { ...empty, backlog: ["a", "b"], todo: ["x"] };

    const moved = moveCard(columns, "a", "todo", 0);

    expect(moved.done).toBe(columns.done);
    const all = Object.values(moved).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it("neighbors of a column with two cards", () => {
    expect(neighbors(["a", "b"], "a")).toEqual({
      afterId: null,
      beforeId: "b",
    });
    expect(neighbors(["a", "b"], "b")).toEqual({
      afterId: "a",
      beforeId: null,
    });
  });

  // 🐞 Kart sütunda yoksa indexOf -1 döner ve ilk kart beforeId olarak raporlanıyor:
  it("neighbors: kart sütunda yoksa null/null (ilk kartı komşu sanmaz)", () => {
    expect(neighbors(["a", "b"], "zz")).toEqual({
      afterId: null,
      beforeId: null,
    });
  });

  it("upsertIssue does not mutate the input list", () => {
    const list = [issue("a", "backlog", "F")];

    upsertIssue(list, issue("a", "done", "V"));

    expect(list.map((i) => i.status)).toEqual(["backlog"]);
  });

  it("upsertIssue keeps a single copy when the id already exists", () => {
    const list = [issue("a", "backlog", "F"), issue("b", "backlog", "V")];

    const result = upsertIssue(list, issue("a", "backlog", "k"));

    expect(result.map((i) => i.id)).toEqual(["b", "a"]);
  });

  it.each([null, undefined, 0, "TODO", "Done", "", "__proto__", "toString"])(
    "isStatus(%j) is false",
    (value) => {
      expect(isStatus(value)).toBe(false);
    },
  );
});

describe("dropColumns", () => {
  const base = (): Columns => ({
    backlog: ["a", "b"],
    todo: ["c"],
    in_progress: [],
    in_review: [],
    done: [],
  });

  it("karta bırakınca o kartın yerine geçer", () => {
    expect(dropColumns(base(), "b", "backlog", "a").backlog).toEqual([
      "b",
      "a",
    ]);
  });

  it("sütuna bırakıldı, önizleme kartı oraya koymamış: sona ekler", () => {
    const next = dropColumns(base(), "a", "todo", "todo");

    expect(next.todo).toEqual(["c", "a"]);
    expect(next.backlog).toEqual(["b"]);
  });

  it("sütuna bırakıldı, önizleme kartı zaten koymuş: pano aynı kalır", () => {
    const columns = base();
    expect(dropColumns(columns, "c", "todo", "todo")).toBe(columns);
  });

  it("kendi üstüne bırakılınca pano aynı kalır", () => {
    const columns = base();
    expect(dropColumns(columns, "a", "backlog", "a")).toBe(columns);
  });

  it("boş sütuna bırakınca tek kart olur", () => {
    expect(dropColumns(base(), "c", "done", "done").done).toEqual(["c"]);
  });
});
