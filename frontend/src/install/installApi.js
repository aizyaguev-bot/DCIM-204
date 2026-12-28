// Remote install's requests (api/pxe.js) with every job in English: the server's own state labels are Hebrew.
import { asList, pxeApi as api } from "../api/pxe.js";
import { inEnglish } from "./installModel.js";

export const pxeApi = { ...api, job: id => api.job(id).then(inEnglish), jobs: () => api.jobs().then(data => asList(data, "jobs").map(inEnglish)) };
