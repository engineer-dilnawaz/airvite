import { describe, expect, it } from "vitest";
import { findMentions, mentionTyped, mentionsMe, sameName } from "@landrop/protocol/mentions";

/**
 * A mention travels as plain "@Name" in the words, so recognising it is all a device has: the wrong person tapped, or
 * an email address read as a mention, would send someone to the wrong chat. The same cases as the Android app's.
 */
describe("mentions", () => {
  const sam = { id: "a", name: "Sam" };
  const samLee = { id: "b", name: "Sam Lee" };

  it("lets the longest known name win, so @Sam Lee is not read as @Sam", () => {
    const found = findMentions("hi @Sam Lee and @sam", [sam, samLee], "Me");
    expect(found.map((f) => f.who?.id)).toEqual(["b", "a"]);
    expect([found[0].start, found[0].end]).toEqual([3, 11]);
  });

  it("doesn't take an @ inside a word (an email) or before an unknown name as a mention", () => {
    expect(findMentions("mail sam@Sam.com or @Samuel", [sam], "Me")).toEqual([]);
  });

  it("marks a mention of your own name as you", () => {
    expect(mentionsMe("ping @Brave Panda!", "Brave Panda")).toBe(true);
    expect(mentionsMe("Brave Panda without the at", "Brave Panda")).toBe(false);
    expect(findMentions("@brave panda", [sam], "Brave Panda")).toEqual([{ start: 0, end: 12, self: true }]);
  });

  it("reads two people with the same name as one plain @Name, with no id, so a tap asks which one", () => {
    const first = { id: "3f2a-01", name: "Sam" };
    const second = { id: "9c1d-02", name: "sam" };
    const people = [first, second, samLee];
    const found = findMentions("@Sam and @sam!", people, "Me");
    expect(found.map((f) => [f.start, f.end])).toEqual([[0, 4], [9, 13]]);
    // Both are that name; the chooser lists every one of them.
    expect(people.filter((p) => sameName(p.name, found[0].who!.name)).map((p) => p.id)).toEqual(["3f2a-01", "9c1d-02"]);
    // An old id suffix is just words after the name.
    expect(findMentions("@Sam (3f2a)", people, "Me")[0].end).toBe(4);
  });

  it("makes a name cut short plain words, so a mention backspaced into is no mention", () => {
    const mac = { id: "m", name: "Dilnawaz's Macbook Pro" };
    // Only the full name, ending the word, is a mention.
    expect(findMentions("@Dilnawaz's Mac", [mac], "Me")).toEqual([]);
    expect(findMentions("@Dilnawaz's Macbook Pr", [mac], "Me")).toEqual([]);
    expect(findMentions("@Dilnawaz's Macbook Prox", [mac], "Me")).toEqual([]);
    expect(findMentions("hi @Dilnawaz's Macbook Pro!", [mac], "Me").map((f) => [f.start, f.end, f.who?.id])).toEqual([[3, 26, "m"]]);
    // A shorter name in the chat matches only where it is said in full, and never takes a cut-short longer one's place.
    const short = { id: "d", name: "Dilnawaz" };
    expect(findMentions("@Dilnawaz's Macbook Pro", [mac, short], "Me")[0].who?.id).toBe("m");
    expect(findMentions("@Dilnaw", [mac, short], "Me")).toEqual([]);
    expect(findMentions("@Dilnawaz hi", [mac, short], "Me")[0].who?.id).toBe("d");
    // Your own name cut short isn't you either.
    expect(mentionsMe("@Brave Pand", "Brave Panda")).toBe(false);
  });

  it("suggests from what's typed after the @ up to the cursor", () => {
    expect(mentionTyped("hello @Sa", 9)).toBe("Sa");
    expect(mentionTyped("@", 1)).toBe("");
    expect(mentionTyped("mail sam@x", 10)).toBeUndefined();
    expect(mentionTyped("@sam\nmore", 9)).toBeUndefined();
    // The cursor back inside the name: only what's before it.
    expect(mentionTyped("hi @Samuel", 6)).toBe("Sa");
  });
});
