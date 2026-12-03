import { describe, expect, it } from "vitest";
import { extractIpAddress } from "./ip-address";

describe("extractIpAddress", () => {
  it("reads the plain text body returned by ip echo services", () => {
    expect(extractIpAddress("203.0.113.7\n", "ipv4")).toBe("203.0.113.7");
  });

  it("reads IPv6 text bodies", () => {
    expect(extractIpAddress(" 2001:db8::1 \n", "ipv6")).toBe("2001:db8::1");
  });

  it("reads the first address of a JSON body", () => {
    expect(extractIpAddress('{"origin": "198.51.100.9, 10.0.0.1"}', "ipv4")).toBe("198.51.100.9");
  });

  it("ignores addresses of the other family", () => {
    expect(extractIpAddress("2001:db8::1", "ipv4")).toBeNull();
    expect(extractIpAddress("203.0.113.7", "ipv6")).toBeNull();
  });

  it("rejects bodies without an address", () => {
    expect(extractIpAddress("blocked", "ipv4")).toBeNull();
    expect(extractIpAddress("", "ipv4")).toBeNull();
  });
});
