import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, appSettingsTable } from "@workspace/db";
import {
  assignmentKey, createCategory, deleteCategory, getAssignment, getCategory,
  listCategories, publishedCategories, setAssignment, setNetworkCapability, updateCategory,
} from "./coachCategories";
import { networkTrainersAt } from "./networkCoach";

test("subcategory lifecycle, exact assignments, publication and inherited parent booking category", async () => {
  const tag = randomUUID();
  const gym = 900000031, otherGym = 900000032;
  const trainer = `sub-test-${tag}`, otherTrainer = `sub-other-${tag}`;
  const base = { summary: "", benefits: [], details: "", imageUrl: "", published: true };
  const parent = await createCategory({ ...base, title: `Parent ${tag}` });
  const ids = [parent.id];
  try {
    await assert.rejects(createCategory({ ...base, title: "Invalid", parentId: "missing-parent" }));
    const a = await createCategory({ ...base, title: `A ${tag}`, parentId: parent.id }); ids.push(a.id);
    const b = await createCategory({ ...base, title: `B ${tag}`, parentId: parent.id }); ids.push(b.id);
    await assert.rejects(createCategory({ ...base, title: "Third level", parentId: a.id }));
    await assert.rejects(updateCategory(a.id, { ...base, title: "Moved", parentId: b.id }));
    await assert.rejects(setNetworkCapability(a.id, true));
    await setNetworkCapability(parent.id, true);
    await updateCategory(a.id, { ...base, title: `Renamed ${tag}` });
    assert.equal((await getCategory(a.id))?.parentId, parent.id);
    assert.deepEqual((await setAssignment(gym, trainer, [a.id])).categoryIds, [parent.id, a.id]);
    await setAssignment(gym, otherTrainer, [b.id]);
    await setAssignment(otherGym, trainer, [b.id]);
    const roster = async () => [{ id: trainer, name: "Same Name", staffId: 900000031 }, { id: otherTrainer, name: "Same Name", staffId: 900000032 }];
    const aCoaches = await networkTrainersAt(gym, roster, [parent.id], a.id);
    assert.deepEqual(aCoaches.map(t => t.id), [trainer]);
    assert.equal(aCoaches[0].categoryId, parent.id); // prices/bookings remain parent-owned
    assert.deepEqual(await networkTrainersAt(otherGym, roster, [parent.id], a.id), []);
    assert.deepEqual((await networkTrainersAt(gym, roster, [parent.id], b.id)).map(t => t.id), [otherTrainer]);
    await updateCategory(a.id, { ...base, title: `A ${tag}`, published: false });
    assert.ok(!publishedCategories(await listCategories()).some(c => c.id === a.id));
    await updateCategory(parent.id, { ...base, title: `Parent ${tag}`, published: false });
    assert.ok(!publishedCategories(await listCategories()).some(c => c.id === b.id));
    await updateCategory(parent.id, { ...base, title: `Parent ${tag}` });
    assert.ok(publishedCategories(await listCategories()).some(c => c.id === b.id));
    await deleteCategory(b.id);
    assert.ok(!(await getAssignment(gym, otherTrainer)).categoryIds.includes(b.id));
    await assert.rejects(setAssignment(gym, trainer, [b.id]));
    await deleteCategory(parent.id);
    assert.equal(await getCategory(a.id), null);
    assert.equal(await getCategory(parent.id), null);
    assert.deepEqual((await getAssignment(gym, trainer)).categoryIds, []);
  } finally {
    for (const id of ids) await deleteCategory(id).catch(() => undefined);
    await db.delete(appSettingsTable).where(inArray(appSettingsTable.key, [
      assignmentKey(gym, trainer), assignmentKey(gym, otherTrainer), assignmentKey(otherGym, trainer),
    ]));
    assert.equal((await db.select().from(appSettingsTable)
      .where(eq(appSettingsTable.key, assignmentKey(gym, trainer)))).length, 0);
  }
});
