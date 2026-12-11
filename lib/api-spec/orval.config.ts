import { defineConfig, InputTransformerFn } from "orval";
import path from "path";

const root = path.resolve(__dirname, "..", "..");
const apiClientReactSrc = path.resolve(root, "lib", "api-client-react", "src");
const apiZodSrc = path.resolve(root, "lib", "api-zod", "src");

// Our exports make assumptions about the title of the API being "Api" (i.e. generated output is `api.ts`).
const titleTransformer: InputTransformerFn = (config) => {
  config.info ??= {};
  config.info.title = "Api";

  return config;
};

export default defineConfig({
  "api-client-react": {
    input: {
      target: "./openapi.yaml",
      override: {
        transformer: titleTransformer,
      },
    },
    output: {
      workspace: apiClientReactSrc,
      target: "generated",
      client: "react-query",
      mode: "split",
      baseUrl: "/api",
      clean: true,
      prettier: true,
      override: {
        fetch: {
          includeHttpResponseReturnType: false,
        },
        mutator: {
          path: path.resolve(apiClientReactSrc, "custom-fetch.ts"),
          name: "customFetch",
        },
      },
    },
  },
  zod: {
    input: {
      target: "./openapi.yaml",
      override: {
        transformer: titleTransformer,
      },
    },
    output: {
      workspace: apiZodSrc,
      client: "zod",
      target: "generated",
      schemas: { path: "generated/types", type: "typescript" },
      mode: "split",
      clean: true,
      prettier: true,
      override: {
        zod: {
          coerce: {
            query: ['boolean', 'number', 'string'],
            param: ['boolean', 'number', 'string'],
            body: ['bigint', 'date'],
            response: ['bigint', 'date'],
          },
        },
        useDates: true,
        useBigInt: true,
        // Mixed path + query parameters otherwise export two different
        // GetLiveTrainerProfileParams symbols from the Zod barrel.
        // The route explicitly validates its path and branch query.
        operations: {
          updatePartnerBranchWorkforceMember: { zod: { generate: { param: false } } },
          archivePartnerBranchWorkforceMember: { zod: { generate: { param: false } } },
          searchBiometricMembers: { zod: { generate: { param: false } } },
          getLiveTrainerProfile: { zod: { generate: { param: false } } },
          getAdminLiveTrainerProfile: { zod: { generate: { param: false } } },
          updateAdminLiveTrainerProfile: { zod: { generate: { param: false } } },
          getOwnTrainerReview: { zod: { generate: { param: false } } },
          saveOwnTrainerReview: { zod: { generate: { param: false } } },
          listNetworkCoachSlots: { zod: { generate: { param: false } } },
          listNetworkCoachPlans: { zod: { generate: { param: false } } },
          updateClientState: { zod: { generate: { param: false } } },
          addClientsToGroup: { zod: { generate: { param: false } } },
          listClientCallLogs: { zod: { generate: { param: false } } },
          createClientCallLog: { zod: { generate: { param: false } } },
          listClients: { zod: { generate: { param: false } } },
          listClientGroups: { zod: { generate: { param: false } } },
          createClientGroup: { zod: { generate: { param: false } } },
          listClientRenewals: { zod: { generate: { param: false } } },
          exportClientRenewals: { zod: { generate: { param: false } } },
          listClientRenewalFollowups: { zod: { generate: { param: false } } },
          createClientRenewalFollowup: { zod: { generate: { param: false } } },
          createClientRenewalCheckout: { zod: { generate: { param: false } } },
        },
      },
    },
  },
});
