import { defineComponent, h, type Component } from 'vue'
import type { PreviewWorkNodeKind } from '@/data/previewWorkPlatforms'
import type { PublishNodeKind } from '@/data/publishPlatforms'
import type { SearchNodeKind } from '@/data/searchPlatforms'
import bilibiliLogo from '@/assets/platforms/bilibili.png'
import douyinLogo from '@/assets/platforms/douyin.png'
import kuaishouLogo from '@/assets/platforms/kuaishou.png'
import pddLogo from '@/assets/platforms/pdd.png'
import wechatChannelsLogo from '@/assets/platforms/wechat-channels.png'
import wechatMpLogo from '@/assets/platforms/wechat-mp.png'
import xiaohongshuLogo from '@/assets/platforms/xiaohongshu.png'

function makeLogoImg(name: string, src: string, alt: string): Component {
  return defineComponent({
    name,
    props: {
      size: { type: [Number, String], default: 16 },
      strokeWidth: { type: [Number, String], default: 2 },
    },
    setup(props, { attrs }) {
      return () => {
        const numeric = Number(props.size)
        const px = Number.isFinite(numeric) ? Math.max(14, numeric + 2) : props.size
        return h('img', {
          src,
          alt,
          width: px,
          height: px,
          draggable: false,
          ...attrs,
          style: [
            attrs.style,
            {
              width: typeof px === 'number' ? `${px}px` : px,
              height: typeof px === 'number' ? `${px}px` : px,
              objectFit: 'contain',
              borderRadius: '3px',
              opacity: 1,
              display: 'block',
            },
          ],
        })
      }
    },
  })
}

export const KuaishouIcon = makeLogoImg('KuaishouIcon', kuaishouLogo, '快手')
export const XiaohongshuIcon = makeLogoImg('XiaohongshuIcon', xiaohongshuLogo, '小红书')
export const DouyinIcon = makeLogoImg('DouyinIcon', douyinLogo, '抖音')
export const BilibiliIcon = makeLogoImg('BilibiliIcon', bilibiliLogo, 'B站')
export const WechatMpIcon = makeLogoImg('WechatMpIcon', wechatMpLogo, '微信公众号')
export const WechatChannelsIcon = makeLogoImg('WechatChannelsIcon', wechatChannelsLogo, '微信视频号')
export const PddVideoIcon = makeLogoImg('PddVideoIcon', pddLogo, '多多视频')

/** 微信双气泡品牌图标（兼容 Lucide/BaseNode 的 size 属性） */
export const WechatIcon: Component = defineComponent({
  name: 'WechatIcon',
  props: {
    size: { type: [Number, String], default: 16 },
    strokeWidth: { type: [Number, String], default: 2 },
  },
  setup(props, { attrs }) {
    return () => {
      const numeric = Number(props.size)
      const px = Number.isFinite(numeric) ? Math.max(13, numeric + 1) : props.size
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: px,
          height: px,
          fill: 'none',
          xmlns: 'http://www.w3.org/2000/svg',
          ...attrs,
          style: [
            attrs.style,
            {
              width: typeof px === 'number' ? `${px}px` : px,
              height: typeof px === 'number' ? `${px}px` : px,
              display: 'block',
            },
          ],
        },
        [
          h('path', {
            d: 'M9.5 4C5.36 4 2 6.84 2 10.35c0 1.97 1.07 3.74 2.74 4.91l-.68 2.04 2.38-1.19c.95.3 1.98.46 3.06.46.32 0 .64-.02.95-.05-.21-.6-.32-1.24-.32-1.9 0-3.27 3.05-5.92 6.81-5.92.24 0 .48.01.71.03C16.95 5.99 13.56 4 9.5 4zm-2.55 5.2a.95.95 0 1 1 0-1.9.95.95 0 0 1 0 1.9zm5.1 0a.95.95 0 1 1 0-1.9.95.95 0 0 1 0 1.9z',
            fill: '#07C160',
          }),
          h('path', {
            d: 'M16.94 9.85c-3.17 0-5.74 2.18-5.74 4.86 0 2.69 2.57 4.87 5.74 4.87.77 0 1.5-.13 2.17-.36l1.88.94-.53-1.61c1.35-.91 2.22-2.29 2.22-3.84 0-2.68-2.57-4.86-5.74-4.86zm-1.94 4.1a.78.78 0 1 1 0-1.56.78.78 0 0 1 0 1.56zm3.88 0a.78.78 0 1 1 0-1.56.78.78 0 0 1 0 1.56z',
            fill: '#07C160',
          }),
        ],
      )
    }
  },
})

export const PUBLISH_PLATFORM_ICONS: Record<PublishNodeKind, Component> = {
  'publish-kuaishou': KuaishouIcon,
  'publish-xiaohongshu': XiaohongshuIcon,
  'publish-douyin': DouyinIcon,
  'publish-bilibili': BilibiliIcon,
  'publish-wechat-mp': WechatMpIcon,
  'publish-wechat-channels': WechatChannelsIcon,
  'publish-pdd': PddVideoIcon,
}

export const SEARCH_PLATFORM_ICONS: Record<SearchNodeKind, Component> = {
  'search-kuaishou': KuaishouIcon,
  'search-xiaohongshu': XiaohongshuIcon,
  'search-douyin': DouyinIcon,
  'search-bilibili': BilibiliIcon,
  'search-wechat-mp': WechatMpIcon,
  'search-wechat-channels': WechatChannelsIcon,
  'search-pdd': PddVideoIcon,
}

export const PREVIEW_WORK_PLATFORM_ICONS: Record<PreviewWorkNodeKind, Component> = {
  'preview-work-kuaishou': KuaishouIcon,
  'preview-work-xiaohongshu': XiaohongshuIcon,
  'preview-work-douyin': DouyinIcon,
  'preview-work-bilibili': BilibiliIcon,
  'preview-work-wechat-mp': WechatMpIcon,
  'preview-work-wechat-channels': WechatChannelsIcon,
  'preview-work-pdd': PddVideoIcon,
}
