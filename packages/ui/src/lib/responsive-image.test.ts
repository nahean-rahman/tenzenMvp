import { describe, expect, it } from "vitest";
import { IMAGE_SIZES, isPublicFileUrl, responsiveImage } from "./responsive-image";

const ID = "0190a1b2-3c4d-7e5f-8a9b-0c1d2e3f4a5b";

describe("responsiveImage (T4-F7)", () => {
  it("adds srcset over the UPL-09 renditions and uses the widest one as src", () => {
    const src = `https://staging.tenzen.example/api/v1/files/${ID}`;
    expect(responsiveImage(src, IMAGE_SIZES.productCard)).toEqual({
      srcSet: `${src}?w=320 320w, ${src}?w=640 640w, ${src}?w=1200 1200w`,
      sizes: IMAGE_SIZES.productCard,
      src: `${src}?w=1200`,
    });
    expect(responsiveImage(`/api/v1/files/${ID}`, "64px").srcSet).toContain(`/api/v1/files/${ID}?w=320 320w`);
  });

  it.each([
    `/api/v1/uploads/${ID}/content`,
    "/images/sample/collection-banner.webp",
    `blob:https://x.example/${ID}`,
    `/api/v1/files/${ID}?w=640`,
    `/api/v1/files/not-a-uuid`,
    `https://evil.example/api/v1/files/${ID}/x`,
  ])("leaves %s unchanged", (src) => {
    expect(isPublicFileUrl(src)).toBe(false);
    expect(responsiveImage(src, "100vw")).toEqual({ src });
  });
});
