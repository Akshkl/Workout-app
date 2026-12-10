import { describe, expect, it } from "vitest";
import { errorText } from "./localLLM";

describe("errorText", () => {
  it("never returns undefined", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("plain")).toBe("plain");
    expect(errorText(undefined)).toBe("unknown error");
    expect(errorText({ reason: "destroyed" })).toBe("destroyed");
    expect(errorText({ message: undefined })).not.toMatch(/undefined/);
    expect(errorText(new (class GPUOutOfMemoryError {})())).toBe("GPUOutOfMemoryError with no message");
    expect(errorText(Object.assign(new Error("x"), { name: "OperationError" }))).toBe("OperationError: x");
    expect(errorText({ error: { message: "nested" } })).toContain("nested");
  });
});
