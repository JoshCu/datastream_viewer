// ====================================================================
// The NWM plugin's channel_rt reads (worker-side): the reader is the core's
// data/workers/nwm.js, which the core's COMID table also uses.
// ====================================================================
import { readNwmHour, readNwmSizes } from "../../../data/workers/nwm.js";

export const sizes = ({ url, variables }) => readNwmSizes(url, variables);
export const hour = (msg) => readNwmHour(msg);
