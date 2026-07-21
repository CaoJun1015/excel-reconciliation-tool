import { useState, useEffect } from 'react'

function App() {
  const [healthStatus, setHealthStatus] = useState<string>('检查中...')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // 检查后端健康状态
    fetch('/api/health')
      .then(response => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        return response.json()
      })
      .then(data => {
        setHealthStatus(data.status === 'ok' ? '正常' : '异常')
      })
      .catch(err => {
        setHealthStatus('连接失败')
        setError(err.message)
      })
  }, [])

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-8">
      <div className="max-w-md w-full bg-white rounded-lg shadow-md p-8">
        <h1 className="text-3xl font-bold text-gray-900 mb-6 text-center">
          Excel 对账系统
        </h1>
        
        <div className="space-y-4">
          <div className="bg-blue-50 border border-blue-200 rounded-md p-4">
            <h2 className="text-lg font-semibold text-blue-800 mb-2">
              系统状态
            </h2>
            <p className="text-blue-700">
              前端: <span className="font-medium text-green-600">运行中</span>
            </p>
            <p className="text-blue-700">
              后端: <span className={`font-medium ${
                healthStatus === '正常' ? 'text-green-600' : 
                healthStatus === '连接失败' ? 'text-red-600' : 'text-yellow-600'
              }`}>{healthStatus}</span>
            </p>
            {error && (
              <p className="text-red-500 text-sm mt-2">
                错误: {error}
              </p>
            )}
          </div>
          
          <div className="text-center text-gray-500 text-sm">
            <p>项目初始化完成</p>
            <p className="mt-1">React + TypeScript + Tailwind CSS</p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default App