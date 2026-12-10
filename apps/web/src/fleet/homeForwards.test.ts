import { describe, expect, it } from "vite-plus/test";

import { homeForward } from "./homeForwards";

describe("homeForward (#95: one home)", () => {
  it("sends the phone's Now page to the home", () => {
    expect(homeForward("now", {})).toEqual({});
  });

  it("sends the Classic home to the home, keeping what it had open", () => {
    expect(homeForward("overview", { view: "classic" })).toEqual({});
    expect(homeForward("overview", { view: "classic", open: "need:n1" })).toEqual({
      open: "need:n1",
    });
  });

  it("sends the Repos board, classic or not, to the home", () => {
    expect(homeForward("repos", {})).toEqual({});
    expect(homeForward("repos", { view: "classic" })).toEqual({});
  });

  it("#99: sends the retired Repos page on the phone and its own hub path to the home", () => {
    expect(homeForward("repos", { path: "/fleet/repos" })).toEqual({});
  });

  it("leaves a Repos link that names a repo to the repo page's own forward", () => {
    expect(homeForward("repos", { path: "/fleet/project?app=cfe-drawings" })).toBeNull();
    expect(
      homeForward("repos", { path: "/fleet/project?app=cfe-drawings", view: "classic" }),
    ).toBeNull();
  });

  it("leaves the home and the other hub pages alone", () => {
    expect(homeForward("overview", {})).toBeNull();
    expect(homeForward("overview", { open: "repo:cfe-drawings" })).toBeNull();
    expect(homeForward("answer", {})).toBeNull();
    expect(homeForward("items", { thread: "t1" })).toBeNull();
    expect(homeForward("machines", {})).toBeNull();
  });
});
