import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { migrate, service } from "./db.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== "/studio_test")
	throw Error("Base studio_test requise");
const sql = postgres(url, { onnotice: () => {} });
try {
	await migrate(sql);
	const brandId = randomUUID(),
		principal = randomUUID();
	await sql.begin(async (tx) => {
		await tx`insert into brands(id,slug,name) values(${brandId},${brandId},'Atelier fictif')`;
		await tx`insert into brand_versions(brand_id,number,charter) values(${brandId},1,'Ton chaleureux et vouvoiement')`;
		for (const network of ["instagram", "facebook"])
			await tx`insert into destinations(brand_id,network,postiz_integration_id,enabled,account_type,account_id,display_name) values(${brandId},${network},${randomUUID()},true,${network === "facebook" ? "page" : "instagram_account"},${randomUUID()},'Atelier fictif')`;
		await tx`insert into simulated_accounts select brand_id,postiz_integration_id,network,account_type,account_id,display_name from destinations where brand_id=${brandId}`;
	});
	const studio = service(sql, brandId, principal);
	const { destinations } = await studio.brand(brandId);
	const { campaignId } = await studio.create(
		{
			brandId,
			brief: "Le canapé à remplacer",
			startDate: "2027-01-11",
			endDate: "2027-01-17",
			destinationIds: destinations.map((d) => String(d.id)),
		},
		randomUUID(),
	);
	console.log(
		JSON.stringify({ principal, ...(await studio.get(campaignId)) }, null, 2),
	);
} finally {
	await sql.end();
}
