import type { Sql } from "postgres";

// Ce jeu de démonstration ne modifie jamais une marque existante.
export async function bootstrap(sql: Sql, brand: string) {
	await sql.begin(async (tx) => {
		const created =
			await tx`insert into brands(id,slug,name) values(${brand},'le-budget-simulation','Le Budget · simulation') on conflict(id) do nothing returning id`;
		if (!created.length) return;
		await tx`insert into brand_versions(brand_id,number,charter) values(${brand},1,'Simulation. Ton chaleureux, vouvoiement et humour sans culpabiliser.')`;
		for (const network of ["facebook", "instagram"]) {
			const facebook = network === "facebook";
			await tx`insert into destinations(brand_id,network,account_type,account_id,display_name,postiz_integration_id,enabled)
 values(${brand},${network},${facebook ? "page" : "instagram_account"},${`demo-${network}`},${facebook ? "Page Le Budget · simulation" : "Instagram Le Budget · simulation"},${`simulated-${network}`},true)`;
		}
		await tx`insert into simulated_accounts select brand_id,postiz_integration_id,network,account_type,account_id,display_name from destinations where brand_id=${brand}`;
	});
}
