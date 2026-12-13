import { describe, expect, it } from "vitest";
import {
  compareIssues,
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
