import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import type { ContentHasher } from "../contracts";
/** Hashes local UTF-8 content without sending it to an external service. */
export class ExpoCryptoHasher implements ContentHasher {
  sha256(content: string): Promise<string> {
    return digestStringAsync(CryptoDigestAlgorithm.SHA256, content);
  }
}
