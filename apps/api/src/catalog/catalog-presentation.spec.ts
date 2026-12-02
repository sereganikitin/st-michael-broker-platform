import {
  allowedPresentationAsset,
  polygonPoints,
} from "./catalog-presentation";

describe("catalog presentation sources", () => {
  it("only accepts the project storage bucket and identified focus frames", () => {
    expect(
      allowedPresentationAsset(
        "https://s3.twcstorage.ru/78e92784-7b15-49d6-a490-464f4b38bdad/media/p/plan.png",
      ),
    ).toBe(true);
    expect(
      allowedPresentationAsset(
        "https://stmichael.ru/ksb-focus-20261123/13432138-entry7.webp",
      ),
    ).toBe(true);
    for (const url of [
      "http://127.0.0.1/",
      "https://stmichael.ru.evil.test/ksb-focus-20261123/13432138-entry7.webp",
      "https://s3.twcstorage.ru/other-bucket/a.png",
      "https://user:pass@stmichael.ru/ksb-focus-20261123/13432138-entry7.webp",
      "https://stmichael.ru/api/private",
      "https://stmichael.ru:4430/ksb-focus-20261123/13432138-entry7.webp",
    ])
      expect(allowedPresentationAsset(url)).toBe(false);
  });
  it("parses only numeric polygon geometry, never executes source SVG", () => {
    expect(polygonPoints('<polygon points="1,2 30,4 5,60"/>')).toEqual([
      [1, 2],
      [30, 4],
      [5, 60],
    ]);
    expect(polygonPoints("1,2 30,4 5,60")).toEqual([
      [1, 2],
      [30, 4],
      [5, 60],
    ]);
    for (const input of [
      "<script>alert(1)</script>",
      "1,2 3",
      "1,2 NaN,4 5,6",
      "-1,2 3,4 5,6",
      "1,2 999999,4 5,6",
    ])
      expect(polygonPoints(input)).toEqual([]);
  });
});
