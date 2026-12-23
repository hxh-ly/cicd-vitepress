import test from "node:test";
import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";
// https://vitepress.dev/reference/site-config

const webpackCofig = [
  { text: "Webpack+React脚手架", link: "front-eng/webpack-react" },
  {
    text: "Webpack+ESlint工程配置",
    link: "front-eng/webpack-eslint",
  },
  { text: "Webpack+核心流程", link: "front-eng/webpack-core" },
  {
    text: "Webpack+code_Spliting",
    link: "front-eng/webpack-codesplit",
  },
  {
    text: "Webpack+Tree_Shaking",
    link: "front-eng/webpack-tree_shaking",
  },
  {
    text: "Webpack+loader基础",
    link: "front-eng/webpack-loader",
  },
  {
    text: "CI/CD",
    link: "front-eng/CICD",
  },
  {
    text: "性能优化",
    link: "front-eng/Optimization",
  },
  {
    text: "Vite",
    link: "front-eng/vite-index",
  },
  {
    text: "组件设计",
    link: "front-eng/component-repo",
  },
  {
    text: "测试",
    link: "front-eng/test/test",
  },
];
const reactConfig = [
  { text: "开始", link: "react/index" },
  { text: "React原理", link: "react/react-core" },
  { text: "React-Fiber", link: "react/fiber" },
  { text: "Mini-React", link: "react/mini-react" },
  { text: "ReactPlayground", link: "react/playground" },
  { text: "React+KeepAlive", link: "react/react-keepAlive" },
];
const vueConfig = [
  {
    text: "Vue",
    link: "vue/index.md",
  },
  {
    text: "Vue3 Diff",
    link: "vue/vue3-diff.md",
  },
  {
    text: "Vue3 KeepAlive-LRU",
    link: "vue/keep-lru.md",
  },
];
const leetdCode = [
  { text: "链表", link: "leetcode/link/index" },
  { text: "二叉树", link: "leetcode/tree/recursion" },
  { text: "回溯", link: "leetcode/backTracking/index" },
  { text: "排序算法", link: "leetcode/sort/index" },
  { text: "滑动窗口", link: "leetcode/window/index" },
  { text: "二分查找", link: "leetcode/search/index" },
];
const backEndSidebarConfig = [
  {
    text: "基础与架构",
    collapsed: false,
    items: [
      { text: "体系架构", link: "back-end/system-architecture" },
      { text: "Linux", link: "back-end/linux" },
      { text: "身份认证与安全", link: "back-end/身份认证" },
      { text: "限流", link: "back-end/rateLimit" },
      { text: "分布式事务", link: "back-end/distributed-transaction" },
    ],
  },
  {
    text: "Node.js 与服务端框架",
    collapsed: false,
    items: [
      { text: "NodeJS", link: "back-end/index" },
      { text: "Express", link: "back-end/express" },
      { text: "Nest", link: "back-end/nest" },
      { text: "Nest 微服务", link: "back-end/nest-micro" },
      { text: "Nest 文件上传", link: "back-end/nest_upload" },
      { text: "Puppeteer 并发打印服务", link: "back-end/project-puppeteer" },
    ],
  },
  {
    text: "SQL 数据库",
    collapsed: false,
    items: [
      {
        text: "MySQL",
        collapsed: false,
        items: [
          { text: "SQL 与 MySQL 体系", link: "back-end/sql" },
          { text: "MySQL 索引", link: "back-end/sql-index" },
          { text: "MySQL 锁机制", link: "back-end/sql-lock" },
          { text: "MySQL 主从复制", link: "back-end/sql-master-slave" },
        ],
      },
      {
        text: "PostgreSQL",
        collapsed: false,
        items: [
          { text: "PG 架构与存储原理", link: "back-end/pg/architecture" },
          { text: "PG MVCC、Vacuum 与优化", link: "back-end/pg/mvcc-vacuum" },
          { text: "PG 索引与执行计划调优", link: "back-end/pg/index-tuning" },
          { text: "PG 日常用法与特色能力", link: "back-end/pg/usage" },
          { text: "PG vs MySQL 深度对比", link: "back-end/pg/vs-mysql" },
        ],
      },
    ],
  },
  {
    text: "缓存、消息队列与 IoT",
    collapsed: false,
    items: [
      { text: "Redis", link: "back-end/redis" },
      { text: "消息队列", link: "back-end/mq" },
      { text: "IoT 与 MQTT", link: "back-end/IOT" },
    ],
  },
  {
    text: "容器与部署",
    collapsed: false,
    items: [
      { text: "Docker", link: "back-end/docker" },
      { text: "Deploy / CI-CD", link: "back-end/deploy" },
    ],
  },
];

const backEndNavConfig = [
  {
    text: "基础与架构",
    items: [
      { text: "体系架构", link: "back-end/system-architecture" },
      { text: "Linux", link: "back-end/linux" },
      { text: "身份认证与安全", link: "back-end/身份认证" },
      { text: "限流", link: "back-end/rateLimit" },
      { text: "分布式事务", link: "back-end/distributed-transaction" },
    ],
  },
  {
    text: "Node.js 与框架",
    items: [
      { text: "NodeJS", link: "back-end/index" },
      { text: "Express", link: "back-end/express" },
      { text: "Nest", link: "back-end/nest" },
      { text: "Nest 微服务", link: "back-end/nest-micro" },
      { text: "Nest 文件上传", link: "back-end/nest_upload" },
      { text: "Puppeteer 并发打印服务", link: "back-end/project-puppeteer" },
    ],
  },
  {
    text: "SQL 数据库（MySQL）",
    items: [
      { text: "SQL 与 MySQL 体系", link: "back-end/sql" },
      { text: "MySQL 索引", link: "back-end/sql-index" },
      { text: "MySQL 锁机制", link: "back-end/sql-lock" },
      { text: "MySQL 主从复制", link: "back-end/sql-master-slave" },
    ],
  },
  {
    text: "SQL 数据库（PostgreSQL）",
    items: [
      { text: "PG 架构与存储原理", link: "back-end/pg/architecture" },
      { text: "PG MVCC、Vacuum 与优化", link: "back-end/pg/mvcc-vacuum" },
      { text: "PG 索引与执行计划调优", link: "back-end/pg/index-tuning" },
      { text: "PG 日常用法与特色能力", link: "back-end/pg/usage" },
      { text: "PG vs MySQL 深度对比", link: "back-end/pg/vs-mysql" },
    ],
  },
  {
    text: "中间件与部署",
    items: [
      { text: "Redis", link: "back-end/redis" },
      { text: "消息队列", link: "back-end/mq" },
      { text: "IoT 与 MQTT", link: "back-end/IOT" },
      { text: "Docker", link: "back-end/docker" },
      { text: "Deploy / CI-CD", link: "back-end/deploy" },
    ],
  },
];

const mobileConfig = [
  { text: "web-适配", link: "mobile/rem.md" },
  { text: "小程序", link: "mobile/mini-app.md" },
  { text: "electron", link: "electron/index.md" },
  { text: "鸿蒙 HarmonyOS 7 架构与面试速通", link: "mobile/harmony-os7" },
];
const htmlConfig = [{ text: "html", link: "interview/html-interview" }];
const microFrontend = [
  { text: "微前端", link: "micro-frontend/index" },
  { text: "微前端JS隔离", link: "micro-frontend/js-micro-front" },
  { text: "微前端css隔离", link: "micro-frontend/css-micro-front" },
  { text: "微前端乾坤方案", link: "micro-frontend/qiankun" },
  { text: "微前端无界方案", link: "micro-frontend/wujie" },
];
const browserConfig = [
  {
    text: "浏览器原理",
    link: "browser/index",
  },
];
const cssConfig = [
  {
    text: "CSS",
    link: "css/index",
  },
];
const AiConfig = [
  {
    text: "大模式面试题",
    link: "ai/interview",
  },
  {
    text:'cordis',
    link:'ai/cordis'
  },
  {
    text:'deepseek harness',
    link:'ai/dsh'
  },
  {
    text:'tool',
    link:'ai/tool'
  },
  {
    text: "RAG",
    link: "ai/rag",
  },
  {
    text: "Agent",
    link: "ai/agent",
  },
  {
    text: "Agent记忆管理",
    link: "ai/agent-memory",
  },
];
const K8sConfig = [
  { text: "01. 介绍与核心概念", link: "k8s/intro" },
  { text: "02. 核心架构与运行原理", link: "k8s/system-architecture" },
  { text: "03. 核心配置与 YAML 实战", link: "k8s/config" },
  { text: "04. 初始化、部署与发布更新", link: "k8s/deploy-init" },
  { text: "05. 日常排障指南", link: "k8s/troubleshooting" },
  { text: "06. 进阶实战与最佳实践", link: "k8s/advanced" },
];
export default withMermaid(
  defineConfig({
    vite: {
      assetsInclude: ["**/*.awebp"],
    },
    base: process.env.BASE_PATH || "/blog",
    title: "axuaxu",
    description: "知识体系，技能树",
    srcDir: "./src",
    themeConfig: {
      logo: "/logo.png",
      // https://vitepress.dev/reference/default-theme-config
      search: {
        provider: "local",
      },
      nav: [
        { text: "AI", link: "ai/interview" },
        {
          text: "K8s",
          items: K8sConfig,
        },
        { text: "作品集", link: "/project/" },
        {
          text: "后端",
          items: backEndNavConfig,
        },
        {
          text: "前端基础",
          items: [
            { text: "React", link: "/react" },
            { text: "Vue", link: "/vue" },
            {
              text: "JS基础",
              link: "/base-js",
            },
            {
              text: "TypeScript",
              link: "/typescript",
            },
            {
              text: "Next",
              link: "/nextjs",
            },
          ],
        },
        {
          text: "前端工程化",
          items: webpackCofig,
        },
        {
          text: "算法",
          items: leetdCode,
        },
        {
          text: "跨端",
          items: [...mobileConfig],
        },
      ],
      sidebar: [
        {
          text: "AI",
          items: AiConfig,
        },
        {
          text:'K8s',
          items:K8sConfig
        },
        {
          text: "后端",
          items: backEndSidebarConfig,
        },
        {
          text: "前端工程化",
          items: webpackCofig,
        },
        {
          text: "React",
          items: reactConfig,
        },
        {
          text: "算法",
          items: leetdCode,
        },
        {
          text: "跨端",
          items: mobileConfig,
        },
        {
          text: "HTML",
          items: htmlConfig,
        },
        {
          text: "微前端",
          items: microFrontend,
        },
        {
          text: "浏览器原理",
          items: browserConfig,
        },
        {
          text: "css",
          items: cssConfig,
        },
        {
          text: "Vue",
          items: vueConfig,
        },
      ],
      socialLinks: [{ icon: "github", link: "https://github.com/hxh-ly/" }],
      footer: {
        message: "Released under the MIT License.",
        copyright: "Copyright © 2022-present axuaxu",
      },
    },
  }),
);
