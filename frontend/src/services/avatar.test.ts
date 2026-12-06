import { avatarPath, avatarProblem } from "./avatar";

describe("avatar", () => {
  it("accepts only small JPEG, PNG or WebP files", () => {
    expect(avatarProblem({ type: "image/png", size: 1000 })).toBe("");
    expect(avatarProblem({ type: "image/gif", size: 1000 })).toMatch(/JPEG, PNG or WebP/);
    expect(avatarProblem({ type: "image/jpeg", size: 3 * 1024 * 1024 })).toMatch(/2 MB/);
  });

  it("stores the photo at <user id>/avatar.jpg", () => {
    expect(avatarPath("u1")).toBe("u1/avatar.jpg");
  });
});
