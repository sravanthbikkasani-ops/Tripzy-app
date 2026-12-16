import { describe, it, expect } from "vitest";
import { dishOf, landmarkOf, stopQuery, photoMatchesStop, isFoodStop } from "../src/utils/stopMedia";

describe("stop photos: dish first for DINE, landmark for EXPLORE", () => {
  it("extracts the dish, not the restaurant", () => {
    expect(dishOf("Famous Hyderabadi Mutton Biryani")).toBe("Hyderabadi biryani"); expect(dishOf("Irani Chai and Osmania biscuits")).toBe("Irani chai"); expect(dishOf("Masala Dosa at Udupi")).toBe("Masala dosa"); expect(dishOf("Walk around")).toBeNull();
  });
  it("food stops query the dish; sight stops query the landmark; stay/transit nothing", () => {
    expect(stopQuery("Lunch at Shadab", "Famous Hyderabadi Mutton Biryani", "food")).toMatchObject({ kind: "dish", q: "Hyderabadi biryani" });
    expect(stopQuery("Nimrah Cafe", "Irani Chai and Osmania biscuits", "sight")).toMatchObject({ kind: "dish", q: "Irani chai" });
    expect(stopQuery("Lunch at Unknown Place", "", "food")).toBeNull();
    expect(stopQuery("Visit Golconda Fort (evening)", "", "sight")).toMatchObject({ kind: "landmark", q: "Golconda Fort" });
    expect(stopQuery("Hotel", "", "stay")).toBeNull(); expect(landmarkOf("Explore Laad Bazaar - bangles")).toBe("Laad Bazaar"); expect(isFoodStop("Check-in at hotel")).toBe(false);
  });
  it("a photo naming another monument is rejected for this stop", () => {
    expect(photoMatchesStop("Taj Mahal at dawn", "Nimrah Cafe")).toBe(false); expect(photoMatchesStop("Charminar", "Charminar")).toBe(true); expect(photoMatchesStop("Street food", "Nimrah Cafe")).toBe(true);
  });
});
