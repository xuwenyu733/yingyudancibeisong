import { launchWeb } from './utils/browser-start'

void launchWeb(() => import('./main'))
