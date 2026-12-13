import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connect } from "./config.js";
import { catalog } from "./tools.js";

try {
	const { sql, studio } = await connect();
	const server = catalog(studio);
	server.server.onclose = () => {
		void sql.end();
	};
	await server.connect(new StdioServerTransport());
} catch {
	console.error(
		"Connexion Studio impossible. Vérifiez la configuration et la base.",
	);
	process.exit(1);
}
