export declare const WHOLE_ITEMS_MAX: number;

export interface LeanComment {
  readonly id: string;
  readonly kind: string;
  readonly testId?: string | null;
  readonly withdrawnAt?: unknown;
  readonly answer?: unknown;
  readonly withDev?: boolean;
  readonly routed?: unknown;
  readonly escalatedAt?: unknown;
}

export declare function isOpenComment(comment: LeanComment, tested: ReadonlySet<string>): boolean;

export declare function testedIds(
  comments: ReadonlyArray<Pick<LeanComment, "kind" | "testId">>,
): Set<string>;
