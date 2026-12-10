import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, parseErrorBody } from "./api";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("parseErrorBody", () => {
  it("API hata formatını tanır", () => {
    expect(
      parseErrorBody({
        error: {
          code: "VALIDATION_ERROR",
          message: "x",
          details: [{ path: "a", message: "b" }],
        },
      }),
    ).toEqual({
      code: "VALIDATION_ERROR",
      message: "x",
      details: [{ path: "a", message: "b" }],
    });
  });

  it.each([
    ["null", null],
    ["metin", "Bad Gateway"],
    ["error alanı yok", { message: "x" }],
    ["code metin değil", { error: { code: 500, message: "x" } }],
    ["message yok", { error: { code: "X" } }],
  ])("formata uymayan gövde (%s) → null", (_name, body) => {
    expect(parseErrorBody(body)).toBeNull();
  });
});

describe("apiFetch", () => {
  it("API adresine çerezle (credentials: include) istek atar ve JSON döner", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { status: "ok" }));

    await expect(apiFetch("/healthz")).resolves.toEqual({ status: "ok" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://api.test/healthz");
    expect(init?.credentials).toBe("include");
  });

  it("gövde varsa Content-Type: application/json ekler", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, { id: "1" }));

    await apiFetch("/items", {
      method: "POST",
      body: JSON.stringify({ a: 1 }),
    });

    const headers = new Headers(fetchMock.mock.calls[0]![1]?.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("verilmiş Content-Type'ı ezmez", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));

    await apiFetch("/x", {
      method: "POST",
      body: "a",
      headers: { "Content-Type": "text/plain" },
    });

    const headers = new Headers(fetchMock.mock.calls[0]![1]?.headers);
    expect(headers.get("Content-Type")).toBe("text/plain");
  });

  it("başarılı yanıtın gövdesi JSON değilse null döner (hata fırlatmaz)", async () => {
    fetchMock.mockResolvedValueOnce(new Response("düz metin", { status: 200 }));

    await expect(apiFetch("/x")).resolves.toBeNull();
  });

  it("204 → undefined", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(apiFetch("/x", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("API hatası → status, code, message ve details taşıyan ApiError", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(400, {
        error: {
          code: "VALIDATION_ERROR",
          message: "Geçersiz istek",
          details: [{ path: "name", message: "Boş olamaz" }],
        },
      }),
    );

    const error = await apiFetch("/x").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Geçersiz istek",
      details: [{ path: "name", message: "Boş olamaz" }],
    });
  });

  it("API formatında olmayan hata (ör. proxy'nin HTML 502 sayfası) → UNKNOWN_ERROR", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("<html>Bad Gateway</html>", { status: 502 }),
    );

    await expect(apiFetch("/x")).rejects.toMatchObject({
      status: 502,
      code: "UNKNOWN_ERROR",
    });
  });

  it("ağ hatası → status 0, NETWORK_ERROR", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(apiFetch("/x")).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    });
  });
});
