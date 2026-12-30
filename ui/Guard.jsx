import { t } from '../i18n/index.js'
import { Component } from 'react'

export class Guard extends Component {
  state = { error: null }
  static getDerivedStateFromError = (error) => ({ error })
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <pre className="failure">
        {error.message}
        {'\n'}
        <button onClick={() => this.setState({ error: null })}>{t('重试')}</button>
      </pre>
    )
  }
}
