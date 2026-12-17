// Master data writes: contacts and items, created with run-tagged external references and SKUs.

import type { RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import { businessContact, item, judgeRefusal, judgeWrite, needs, privateContact, ref, requireOperation, requireScopes, send, setup, str, contactBody, itemBody, syntheticOib, type Obj } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `master-data.${id}`, title, run });

export const masterDataSuite: SuiteDefinition = {
  id: "master-data",
  title: "Contacts and items",
  description: "Creates a business and a private contact and an item (run-tagged external references and SKU), finds them by reference and SKU, updates a contact, and checks that a repeated reference returns the same contact and a duplicate SKU is refused. DEMO only; creates data.",
  negative: false,
  writes: true,
  plan: () => [
    t("contact-create", "Create a business contact (POST /contacts)", async (ctx) => (await businessContact(ctx)).outcome),
    t("contact-create-private", "Create a private (consumer) contact", async (ctx) => (await privateContact(ctx)).outcome),
    t("contact-ref-repeat", "The same external reference returns the existing contact (200, same id)", async (ctx) => {
      const first = needs(await businessContact(ctx), "The business test contact");
      const body = { ...contactBody(ctx, "business", str(first.registration_id) ?? syntheticOib()) };
      const ex = await send(ctx, { key: "biz:contact-repeat", operationId: "contactCreate", body });
      return judgeWrite(ex, { expected: "200 Contact: the existing contact for this external reference, nothing created", statuses: [200], check: (j) => sameId(j, first) });
    }),
    t("contact-by-ref", "GET /contacts/by-ref/{external_ref} finds the contact", async (ctx) => {
      requireOperation(ctx, "contactByRef");
      await requireScopes(ctx, ["contacts.read"]);
      const first = needs(await businessContact(ctx), "The business test contact");
      const ex = await send(ctx, { key: "biz:contact-by-ref", operationId: "contactByRef", pathParams: { external_ref: ref(ctx, "contact-business") } });
      return judgeWrite(ex, { expected: "200 Contact with the same id", statuses: [200], check: (j) => sameId(j, first) });
    }),
    t("contact-update", "Update the contact (PUT /contacts/{id})", async (ctx) => {
      requireOperation(ctx, "contactUpdate");
      const first = needs(await businessContact(ctx), "The business test contact");
      const note = `Updated by the API Test Runner ${ctx.tag}`;
      const body = { ...contactBody(ctx, "business", str(first.registration_id) ?? ""), note };
      const ex = await send(ctx, { key: "biz:contact-update", operationId: "contactUpdate", pathParams: { id: String(first.id) }, body });
      return judgeWrite(ex, {
        expected: "200 Contact with the new note",
        statuses: [200],
        check: (j) => (j.note === note ? { problems: [], checks: ["note updated"] } : { problems: [`note is ${JSON.stringify(j.note)}, expected the new value.`], checks: [] }),
      });
    }),
    t("item-create", "Create an item with a SKU (POST /items)", async (ctx) => (await item(ctx)).outcome),
    t("item-by-sku", "GET /items/by-sku/{sku} finds the item", async (ctx) => {
      requireOperation(ctx, "itemBySku");
      await requireScopes(ctx, ["items.read"]);
      const it = needs(await item(ctx), "The test item");
      const ex = await send(ctx, { key: "biz:item-by-sku", operationId: "itemBySku", pathParams: { sku: String(it.sku) } });
      return judgeWrite(ex, { expected: "200 Item with the same id", statuses: [200], check: (j) => sameId(j, it) });
    }),
    t("item-duplicate-sku", "A second item with the same SKU is refused (duplicate_sku)", async (ctx) => {
      const s = await setup(ctx);
      needs(await item(ctx), "The test item");
      const body = itemBody(ctx, s, { external_ref: ref(ctx, "item-duplicate") });
      const ex = await send(ctx, { key: "biz:item-duplicate", operationId: "itemCreate", body });
      return judgeRefusal(ex, { expected: "409 duplicate_sku, nothing created", statuses: [409, 422], codes: ["duplicate_sku"] });
    }),
  ],
};

function sameId(j: Obj, first: Obj) {
  return str(j.id) === str(first.id) ? { problems: [], checks: [`same id ${str(first.id)}`] } : { problems: [`id is ${str(j.id)}, expected the existing ${str(first.id)}.`], checks: [] };
}
