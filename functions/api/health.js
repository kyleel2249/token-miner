// DataX-style explicit Pages route. Shared dispatcher preserves the existing API contract.
import { onRequest as dispatch } from "./[[path]].js";
export const onRequest = context => dispatch(context);
