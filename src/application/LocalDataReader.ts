import type {
  DataQuery,
  DataQueryResult,
  DataReader,
  SessionRepository,
} from "../contracts";
import { querySessions, validateDataQuery } from "../domain";
/** Reads bounded, typed session summaries without assuming coverage or training policy. */
export class LocalDataReader implements DataReader {
  constructor(private readonly repository: SessionRepository) {}
  async query(query: DataQuery): Promise<DataQueryResult> {
    validateDataQuery(query);
    return querySessions(await this.repository.list(), query);
  }
}
