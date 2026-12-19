import createApp from './app'
import { services } from './services'

const running = services()
const app = createApp(running)

/** The connection to Redis, if there is one, to close when the website stops */
export const { redis } = running

export default app
