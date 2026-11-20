import { httpRouter } from "convex/server";
import { IMAGE_PATH_PREFIX, serveImage } from "./media/serve";

const http = httpRouter();

http.route({ pathPrefix: IMAGE_PATH_PREFIX, method: "GET", handler: serveImage });

export default http;
