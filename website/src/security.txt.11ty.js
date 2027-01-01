/**
 * security.txt after RFC 9116: tells where to report a vulnerability. The site is built again with every
 * change, and each build moves the expiry on by a year.
 */
export default class {
  /** The file belongs under /.well-known/ and is plain text, so it takes no layout. */
  data() {
    return { permalink: "/.well-known/security.txt", layout: false, eleventyExcludeFromCollections: true };
  }

  /** @returns the text of the file */
  render() {
    const expires = new Date();
    expires.setUTCFullYear(expires.getUTCFullYear() + 1);
    return [
      "Contact: https://github.com/tak289/nandyard/security/advisories/new",
      "Expires: " + expires.toISOString().slice(0, 19) + "Z",
      "Preferred-Languages: en, de",
      "Canonical: https://nandyard.dev/.well-known/security.txt",
      "Policy: https://github.com/tak289/nandyard/blob/main/SECURITY.md",
      "",
    ].join("\n");
  }
}
