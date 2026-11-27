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
