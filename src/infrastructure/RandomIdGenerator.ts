import { randomUUID } from "expo-crypto";
import type { IdGenerator } from "../contracts";
export class RandomIdGenerator implements IdGenerator {
  next(): string {
    return randomUUID();
  }
}
