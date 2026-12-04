import { InMemoryProposalStore, InMemoryRecipeStore, InMemoryUsageLimiter } from "../../src/store";
import { describeProposalStoreContract } from "./proposal-store.contract";
import { describeRecipeStoreContract } from "./recipe-store.contract";
import { describeSeedContract } from "./seed.contract";
import { describeUsageLimiterContract } from "./usage-limiter.contract";

describeRecipeStoreContract("InMemoryRecipeStore", (clock) => new InMemoryRecipeStore(clock ?? {}));
describeProposalStoreContract("InMemoryProposalStore", () => new InMemoryProposalStore());
describeUsageLimiterContract("InMemoryUsageLimiter", (limits) => new InMemoryUsageLimiter(limits));
describeSeedContract("InMemoryRecipeStore", () => new InMemoryRecipeStore());
